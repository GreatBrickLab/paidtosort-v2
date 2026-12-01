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

    // These mat parts come back with an unsure color guess (Check color), so a closed row has no quick Approve (review F1, A&S L2).
    await expect(page.locator(`.card-compact[data-card="${third}"] .badge-check_color, .card-next[data-card="${second}"] .badge-check_color`)).toHaveCount(2);
    await expect(page.locator(`.card-compact[data-card="${third}"] [data-action="approve"]`)).toHaveCount(0);
    // The sorter confirms the second card's color in the open card, so it is sure; opening the third closes the second to a row.
    await page.locator(`.card-next[data-card="${second}"] [data-action="color"]`).first().click();
    await expect(page.locator(`.card-next[data-card="${second}"] .badge-check_color`)).toHaveCount(0);
    await page.locator(`.card-compact[data-card="${third}"] [data-action="expand"]`).click();
    await expect(page.locator(`.card-next[data-card="${third}"]`)).toBeVisible();

    const quick = page.locator(`.card-compact[data-card="${second}"] [data-action="approve"]`);
    await expect(quick).toHaveAccessibleName('Approve 3001');
    expect(await pill(quick)).toBe(34);
    await quick.click();
    await expect(page.locator(`.card-thin[data-card="${second}"]`)).toContainText('Approved');
    await expect(page.locator(`.card-thin[data-card="${second}"] [data-action="reopen"]`)).toBeFocused();
    await expect(page.locator(`.card-next[data-card="${third}"]`)).toBeVisible(); // the open card stays open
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

// A function, not a glob: a glob's slash-star reads as a comment opener to the LOCKED title check (locked-runs.test.ts).
const CARDS_GET = u => u.pathname.startsWith('/api/v1/scanner/batch/') && u.pathname.endsWith('/card/');
/** Changes every card the batch screen reads (GET .../card/, public shape: results[], UPPER badges, imageUrl), so a test can show the screen a server answer it can't make yet. */
async function editCards(page, edit) {
  await page.unroute(CARDS_GET);
  await page.route(CARDS_GET, async r => {
    if (r.request().method() !== 'GET') return r.fallback();
    const res = await r.fetch(); const body = await res.json();
    for (const c of body.results ?? []) edit(c);
    await r.fulfill({response: res, json: body});
  });
  await page.reload(); await page.waitForSelector('body[data-ready="true"]');
}
async function closedRow(page) {
  const id = await cards(page).first().getAttribute('data-card');
  const open = page.locator(`.card-next[data-card="${id}"] [data-action="collapse"]`);
  if (await open.count()) await open.click();
  return page.locator(`.card-compact[data-card="${id}"]`);
}
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

test('6e.1 review F1 (A&S L2): a closed row has no quick Approve when the card shows Check color or Check mold, even behind a Wanted badge', async ({page, request}) => {
  await ready(page, 390);
  await force(request, ['sure']);
  await shoot(page, await photo(page, ONE));
  await expect(cards(page)).toHaveCount(1);
  await expect(sync(page)).toHaveText(/^All changes synced/); // the card is on the server before any reload
  let row = await closedRow(page);
  await expect(row.locator('[data-action="approve"]'), 'a sure part with no check keeps its quick Approve').toHaveCount(1);
  for (const badges of [['wanted', 'check_color'], ['check_color'], ['check_mold'], ['wanted', 'check_mold'], ['new_lot', 'check_color', 'check_mold']]) {
    await editCards(page, c => { c.badges = badges.map(b => b.toUpperCase()); });
    row = await closedRow(page);
    await expect(row.locator('.c-l2 .badge'), `${badges}`).toHaveCount(1);
    await expect(row.locator('[data-action="approve"]'), `${badges}: open the card to see the check`).toHaveCount(0);
    await row.locator('[data-action="expand"]').click();
    const open = page.locator('.card-next');
    for (const b of badges) await expect(open.locator(`.badges .badge-${b}`), `${badges}: the open card shows ${b}`).toHaveCount(1);
    await expect(open.locator('[data-action="approve"]')).toHaveCount(1);
  }
  await editCards(page, c => { c.badges = ['WANTED']; });
  row = await closedRow(page);
  await expect(row.locator('[data-action="approve"]'), 'Wanted alone keeps the quick Approve').toHaveCount(1);
  await axe(page, '390 checks need an open card');
});

test('6e.1 review F2 (A&S L1): the catalog picture draws only a same-origin /img/ image_url, as sent, and collapses on null, anything else and load failure', async ({page, request}) => {
  await ready(page, 390);
  await force(request, ['sure']);
  await shoot(page, await photo(page, ONE));
  await expect(cards(page)).toHaveCount(1);
  await expect(sync(page)).toHaveText(/^All changes synced/); // the card is on the server before any reload
  const origin = new URL(page.url()).origin;
  const asked = [];
  await page.route(u => u.pathname.startsWith('/img/'), r => { asked.push(new URL(r.request().url()).pathname); return /missing/.test(r.request().url()) ? r.fulfill({status: 404}) : r.fulfill({status: 200, contentType: 'image/png', body: PNG}); });
  const setUrl = async url => {
    await editCards(page, c => { if (c.chosen) c.chosen.imageUrl = url; for (const x of c.identify?.candidates ?? []) x.imageUrl = url; });
    await (await closedRow(page)).locator('[data-action="expand"]').click(); // after a reload no card is open
    await expect(page.locator('.card-next')).toHaveCount(1);
  };
  const pic = page.locator('.card-next [data-slot="catalog-pic"]');

  const good = `${origin}/img/3001_5.webp?v=1`;
  await setUrl(good);
  await expect(pic.locator('img')).toHaveAttribute('src', good);
  await expect.poll(() => pic.locator('img').evaluate(i => i.complete && i.naturalWidth)).toBe(1);
  expect(asked).toContain('/img/3001_5.webp');
  await layoutOk(page, 'with picture');

  for (const ok of ['/img/3001_5.webp', '/img/fig/cty0001.webp', `${origin}/img/3001_5.webp?v=0a1b2c3d`]) {
    await setUrl(ok);
    await expect(pic.locator('img'), `${ok} is used exactly as sent`).toHaveAttribute('src', ok);
  }
  for (const bad of [null, '/\\evil.example/x.png', '//evil.example/img/3001_5.webp', 'https://evil.example/img/3001_5.webp', '/api/v1/me', '/img/../photo/x.webp']) {
    await setUrl(bad);
    await expect(page.locator('.card-next')).toHaveCount(1);
    await expect(page.locator('[data-slot="catalog-pic"]'), String(bad)).toHaveCount(0);
  }
  await setUrl(`${origin}/img/missing_5.webp`); // C15 (addendum 2): a valid value whose fetch is a 404
  await expect(page.locator('.card-next')).toHaveCount(1);
  await expect(page.locator('[data-slot="catalog-pic"]'), 'a picture that fails to load collapses').toHaveCount(0);
  expect(asked).toContain('/img/missing_5.webp');
  await page.locator('.card-next [data-action="collapse"]').click();
  await expect(page.locator('.card-compact [data-slot="catalog-pic"], .card-compact img[src*="/img/"]')).toHaveCount(0); // C15: no box, no broken-image icon, and the row stays slim (L-62)
  for (const h of await heights(page)) expect(h).toBeLessThanOrEqual(80);
  await layoutOk(page, 'picture failed');
});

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
  await expect(page.locator('[data-slot="who"]'), 'announced to screen readers (review N1)').toHaveAttribute('role', 'status');
  await page.unroute('**/api/v1/auth/sign-out');
  await page.route('**/api/v1/auth/sign-out', r => r.fulfill({status: 204}));
  await Promise.all([page.waitForURL(u => u.pathname === '/scanner/sign-in'), out.click()]);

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
