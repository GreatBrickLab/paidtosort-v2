// Slice 6e.1: card direction C (Chris's pick, Nov 30 6:49 AM CT, relayed by Web Boss). Every card is a slim row that opens in
// place; the open card is the "next" one. Controls look small (28 px, Approve 34 px) but keep 44 px taps (L-24). Also the QA
// 03fdd52f baseline: read-only check card copy, sign out on scanner screens, Finds tabs, and 1280 using the width.
import {test, expect} from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import {reset, signIn, startBatch, scanLabel, trackErrors} from './helpers.js';
import {photo} from './photos.js';
import {tapSizes, hitTest, duplicateActions, sidewaysOverflow, cardLayout} from './checks.js';
import {fileURLToPath} from 'node:url';

const CHRIS = fileURLToPath(new URL('../fixtures/chris-mat-4parts-20261128.jpg', import.meta.url));
const ONE = {parts: [{x: 300, y: 200, w: 160, h: 160}]};
const SIZES = {390: {width: 390, height: 844}, 1280: {width: 1280, height: 800}};
const sync = page => page.locator('.live-edge [data-slot="sync"]');
const cards = page => page.locator('.photo-row .card[data-card]');
const force = (request, next) => request.post('/__test/recognizer', {data: {next}});

async function ready(page, w) {
  await page.setViewportSize(SIZES[w]);
  await signIn(page, 'sorterA');
  const id = await startBatch(page, 'U', {stay: true});
  await scanLabel(page, 'a1'); await expect(sync(page)).toHaveText(/^All changes synced/);
  return id;
}
async function shoot(page, file) {
  const chooser = page.waitForEvent('filechooser');
  await page.click('[data-action="upload"]');
  await (await chooser).setFiles(file);
  await expect(page.locator('[data-action="looks-good"]')).toBeEnabled();
  await page.click('[data-action="looks-good"]');
}
async function axe(page, label) {
  await page.evaluate(() => document.activeElement?.blur());
  const {violations} = await new AxeBuilder({page}).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  expect(violations.map(v => `${v.id}: ${v.nodes.map(n => n.target.join(' ')).join(', ')}`), label).toEqual([]);
  expect(await tapSizes(page), `${label} taps`).toEqual([]);
}
/** The visible pill of a control: its padding box (the transparent top and bottom border is tap area only). */
const pill = loc => loc.evaluate(el => { const cs = getComputedStyle(el); return Math.round(el.getBoundingClientRect().height - parseFloat(cs.borderTopWidth) - parseFloat(cs.borderBottomWidth)); });
const heights = page => page.locator('.card-compact').evaluateAll(els => els.map(e => Math.round(e.getBoundingClientRect().height)));
async function layoutOk(page, label, {unique = true} = {}) {
  expect(await cardLayout(page), label).toEqual([]);
  expect(await hitTest(page), label).toEqual([]);
  expect(await sidewaysOverflow(page), label).toBeLessThanOrEqual(0);
  if (unique) expect(await duplicateActions(page), label).toEqual([]); // an open piece list repeats its per-piece link by design (6c.2)
}

let errs;
test.beforeEach(async ({page, request}) => { await reset(request); errs = trackErrors(page); });
test.afterEach(() => { expect(errs, 'console or page errors').toEqual([]); });

for (const w of [390, 1280]) {
  test(`6e.1 slim rows: collapsed rows are at most 80 px, open and close in place, quick Approve decides a sure part, axe 0 @${w}`, async ({page, request}) => {
    await ready(page, w);
    await force(request, ['sure', 'sure', 'sure', 'sure']);
    await shoot(page, CHRIS);
    await expect(cards(page)).toHaveCount(4);
    await expect(page.locator('.card-next')).toHaveCount(1);
    await expect(page.locator('.card-compact')).toHaveCount(3);
    for (const h of await heights(page)) { expect(h).toBeLessThanOrEqual(80); expect(h).toBeGreaterThanOrEqual(56); }
    await layoutOk(page, 'one open');
    await axe(page, `${w} one open`);

    const [first, second, third] = await cards(page).evaluateAll(els => els.map(e => e.dataset.card));
    const open = page.locator(`.card-next[data-card="${first}"]`);
    await expect(open.locator('[data-action="collapse"]')).toHaveAttribute('aria-expanded', 'true');
    expect(await pill(open.locator('[data-action="approve"]'))).toBe(34);
    expect(await pill(open.locator('[data-action="drop"]'))).toBe(28);
    expect(await pill(open.locator('[data-action="qty-plus"]'))).toBe(28);

    await open.locator('[data-action="collapse"]').click();
    await expect(page.locator('.card-next')).toHaveCount(0);
    const row = page.locator(`.card-compact[data-card="${first}"] [data-action="expand"]`);
    await expect(row).toHaveAttribute('aria-expanded', 'false');
    await expect(row).toBeFocused();
    for (const h of await heights(page)) expect(h).toBeLessThanOrEqual(80);
    await layoutOk(page, 'all closed');

    await page.locator(`.card-compact[data-card="${second}"] [data-action="expand"]`).click();
    await expect(page.locator(`.card-next[data-card="${second}"]`)).toBeVisible();
    await expect(page.locator(`#card-h-${second}`)).toBeFocused();

    const quick = page.locator(`.card-compact[data-card="${third}"] [data-action="approve"]`);
    await expect(quick).toHaveAccessibleName('Approve 3001');
    expect(await pill(quick)).toBe(34);
    await quick.click();
    await expect(page.locator(`.card-thin[data-card="${third}"]`)).toContainText('Approved');
    await expect(page.locator(`.card-thin[data-card="${third}"] [data-action="reopen"]`)).toBeFocused();
    await expect(page.locator(`.card-next[data-card="${second}"]`)).toBeVisible(); // the open card stays open
    await expect(sync(page)).toHaveText(/^All changes synced/);
    await layoutOk(page, 'quick approved');
    await axe(page, `${w} after quick approve`);

    if (w === 1280) {
      const list = await page.locator('section[aria-labelledby="drawers-h"]').boundingBox();
      const edge = await page.locator('.live-edge').boundingBox();
      expect(list.width + edge.width).toBeGreaterThan(1100); // QA 03fdd52f: 1280 used only 860 px
      expect(edge.x).toBeGreaterThanOrEqual(list.x + list.width);
    }
  });

  test(`6e.1 a minifig row opens to its value, pieces and choices, and closes to one line @${w}`, async ({page, request}) => {
    await ready(page, w);
    await force(request, ['fig']);
    await shoot(page, await photo(page, ONE));
    await expect(cards(page)).toHaveCount(1);
    const id = await cards(page).first().getAttribute('data-card');
    const fig = page.locator(`.card-next[data-card="${id}"]`);
    await expect(fig.locator('[data-slot="fig-values"]')).toBeVisible();
    await expect(fig.locator('[data-action="fig-pieces"]')).toBeVisible();
    await expect(fig.locator('.card-actions [data-action]')).toHaveText(['Keep as fig', 'Part out', 'Hold: a piece is missing', 'Drop', 'Unknown']);
    await fig.locator('[data-action="collapse"]').click();
    const row = page.locator(`.card-compact[data-card="${id}"]`);
    await expect(row).toContainText('cty0001');
    await expect(row.locator('[data-action="approve"], [data-action="keep-fig"]')).toHaveCount(0); // a fig is decided open
    for (const h of await heights(page)) expect(h).toBeLessThanOrEqual(80);
    expect(await row.locator('.c-l1').evaluate(e => Math.round(e.getBoundingClientRect().height))).toBeLessThanOrEqual(24); // one line, never 5-9
    await row.locator('[data-action="expand"]').click();
    await fig.locator('[data-action="fig-pieces"]').click();
    await expect(fig.locator('.piece-list')).toBeVisible();
    await layoutOk(page, 'fig open', {unique: false});
    await axe(page, `${w} fig open`);
  });
}

test('6e.1 QA baseline: a read-only check card never says "below"; sign out is in the top bar; Finds tabs fit one line at 390 and show the chosen one', async ({page, request, browser}) => {
  const id = await ready(page, 390);
  await force(request, ['unsure']);
  await shoot(page, await photo(page, ONE));
  await expect(page.locator('.card-next[data-state="check_by_hand"] [data-slot="card-state"]')).toHaveText("Naming isn't sure. Check it against the part, pick the right one below, or drop it.");
  await expect(sync(page)).toHaveText(/^All changes synced/);

  const out = page.locator('.topbar [data-action="sign-out"]');
  await expect(out).toHaveText('Sign out');
  await page.route('**/api/v1/auth/sign-out', r => r.fulfill({status: 404, contentType: 'application/problem+json', body: JSON.stringify({code: 'not_found', title: 'Not found'})}));
  await out.click();
  await expect(page.locator('[data-slot="who"]')).toContainText("Couldn't sign out");
  await page.unroute('**/api/v1/auth/sign-out');
  await page.route('**/api/v1/auth/sign-out', r => r.fulfill({status: 204}));
  await Promise.all([page.waitForURL(u => u.pathname === '/'), out.click()]);

  const ctx = await browser.newContext({baseURL: test.info().project.use.baseURL, viewport: SIZES[390]});
  const admin = await ctx.newPage(); const aerrs = trackErrors(admin);
  await signIn(admin, 'admin');
  await admin.goto(`/scanner/batch?id=${id}`); await admin.waitForSelector('body[data-ready="true"]');
  const ro = admin.locator('.card-next[data-state="check_by_hand"]');
  await expect(ro.locator('[data-slot="card-state"]')).toHaveText("Naming isn't sure. Only the batch owner can pick the right part.");
  await expect(ro.locator('[data-action="pick"]')).toHaveCount(0);
  await expect(admin.locator('.topbar [data-action="sign-out"]')).toHaveCount(1);
  await axe(admin, '390 read-only check card');

  await admin.goto('/scanner/finds'); await admin.waitForSelector('body[data-ready="true"]');
  const tabs = admin.locator('[role="tab"]');
  await expect(tabs).toHaveCount(3);
  const boxes = await tabs.evaluateAll(els => els.map(e => { const r = e.getBoundingClientRect(); return {top: Math.round(r.top), h: Math.round(r.height), bg: getComputedStyle(e).backgroundColor}; }));
  expect(new Set(boxes.map(b => b.top)).size, 'all three tabs on one line').toBe(1);
  for (const b of boxes) expect(b.h).toBeLessThanOrEqual(48);
  expect(boxes[0].bg).not.toBe(boxes[1].bg); // the chosen tab (Held figs) is filled; the others are not
  await axe(admin, '390 finds tabs');
  expect(aerrs).toEqual([]);
  await ctx.close();
});
