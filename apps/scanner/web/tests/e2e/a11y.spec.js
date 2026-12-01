// L-24: zero axe findings and 44 px taps at 390x844 and 1280x800, light and dark, in every batch list, batch screen, camera and card state.
// Saves full-page screenshots to SHOTS_DIR when set (for the slice checklist); never committed.
import {test, expect} from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import {reset, signIn, startBatch, scanLabel, trackErrors} from './helpers.js';
import {tapSizes} from './checks.js';
import {photo, TWO_PARTS, SAME_COLOR, DARK} from './photos.js';
import {fileURLToPath} from 'node:url';

const CHRIS = fileURLToPath(new URL('../fixtures/chris-mat-4parts-20261128.jpg', import.meta.url));

const SIZES = {390: {width: 390, height: 844}, 1280: {width: 1280, height: 800}};
const SHOTS = process.env.SHOTS_DIR;

async function setTheme(page, theme) {
  await page.selectOption('[data-action="setting-theme"]', theme);
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
}
async function audit(page, label) {
  await page.evaluate(() => document.activeElement?.blur());
  const {violations} = await new AxeBuilder({page}).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  expect(violations.map(v => `${v.id}: ${v.nodes.map(n => n.target.join(' ')).join(', ')}`), label).toEqual([]);
  expect(await tapSizes(page), `${label} taps`).toEqual([]);
  if (SHOTS) await page.screenshot({path: `${SHOTS}/${label.replace(/[^\w]+/g, '-')}.png`, fullPage: true});
}

async function allStates(page, request, browser, size, theme) {
  await reset(request);
  const errs = trackErrors(page);
  await page.setViewportSize(SIZES[size]);
  const tag = s => `${size} ${theme} ${s}`;
  await page.goto('/scanner/'); await page.waitForSelector('body[data-ready="true"]');
  await setTheme(page, theme); await audit(page, tag('signed out'));
  await signIn(page, 'pending'); await audit(page, tag('no access'));
  await signIn(page, 'nostore'); await audit(page, tag('no store'));
  await signIn(page, 'sorterA'); await audit(page, tag('empty'));
  await startBatch(page); await audit(page, tag('open batch'));
  await page.click('.batch-row-top [data-action="rename"]');
  await page.getByLabel('New name').fill('');
  await page.click('[data-action="save-name"]'); await audit(page, tag('rename error'));
  const b = await browser.newContext({baseURL: test.info().project.use.baseURL});
  const pb = await b.newPage(); await signIn(pb, 'sorterB'); await startBatch(pb); await b.close();
  await signIn(page, 'admin'); await page.click('[data-action="filter-all"]');
  await expect(page.locator('.batch-row')).toHaveCount(2); await audit(page, tag('admin all sorters'));
  await page.route('**/api/v1/scanner/batches**', r => r.fulfill({status: 503, contentType: 'application/problem+json', headers: {'retry-after': '30'},
    body: JSON.stringify({type: 'about:blank', title: 'The scanner is busy', status: 503, code: 'unavailable', request_id: 'req_test'})}));
  await page.reload(); await page.waitForSelector('body[data-ready="true"]');
  await expect(page.locator('[data-action="reload-list"]')).toBeVisible(); await audit(page, tag('load error'));
  expect(errs, 'console or page errors').toEqual([]);
}

async function batchStates(page, request, browser, context, size, theme) {
  await reset(request);
  const errs = trackErrors(page);
  await page.setViewportSize(SIZES[size]);
  const tag = s => `${size} ${theme} ${s}`;
  await signIn(page, 'sorterA'); await setTheme(page, theme);
  await page.goto('/scanner/new'); await page.waitForSelector('body[data-ready="true"]'); await audit(page, tag('new batch'));
  const id = await startBatch(page, 'U', {stay: true}); await audit(page, tag('batch empty'));
  await scanLabel(page, '3d'); await scanLabel(page, 'a-14');
  await expect(page.locator('.live-edge [data-slot="sync"]')).toHaveText(/^All changes synced/); await audit(page, tag('batch drawers'));
  await scanLabel(page, 'x/y'); await audit(page, tag('batch bad label'));
  await context.setOffline(true); await scanLabel(page, 'b2');
  await expect(page.locator('.live-edge [data-slot="sync"]')).toContainText('Offline'); await audit(page, tag('batch offline'));
  await context.setOffline(false);
  await page.route('**/api/v1/scanner/batches/*/events', r => (r.request().method() === 'POST'
    ? r.fulfill({status: 502, contentType: 'application/problem+json', body: JSON.stringify({type: 'about:blank', title: 'Server error', status: 502, code: 'bad_gateway', request_id: 'req_test'})}) : r.continue()));
  await scanLabel(page, 'b3');
  await expect(page.locator('[data-action="retry-sync"]')).toBeVisible(); await audit(page, tag('batch sync error'));
  await page.unroute('**/api/v1/scanner/batches/*/events');
  await page.goto('/scanner/new'); await page.waitForSelector('body[data-ready="true"]'); await audit(page, tag('new batch already open'));
  await signIn(page, 'team'); await page.goto(`/scanner/batch?id=${id}`); await page.waitForSelector('body[data-ready="true"]');
  await expect(page.locator('[data-slot="drawer-form"]')).toBeHidden(); await audit(page, tag('batch read-only'));
  await signIn(page, 'sorterB'); await page.goto(`/scanner/batch?id=${id}`); await page.waitForSelector('body[data-ready="true"]'); await audit(page, tag('batch not found'));
  expect(errs, 'console or page errors').toEqual([]);
}

async function upload(page, picture) {
  const chooser = page.waitForEvent('filechooser');
  await page.click('[data-action="upload"]');
  await (await chooser).setFiles(await photo(page, picture));
}
async function cameraStates(page, request, size, theme) {
  await reset(request);
  const errs = trackErrors(page);
  await page.setViewportSize(SIZES[size]);
  const tag = s => `${size} ${theme} ${s}`;
  await signIn(page, 'sorterA'); await setTheme(page, theme);
  await startBatch(page, 'U', {stay: true}); await scanLabel(page, 'a1');
  await expect(page.locator('.live-edge [data-slot="sync"]')).toHaveText(/^All changes synced/); await audit(page, tag('photo ready'));
  await page.click('[data-action="start-camera"]');
  await expect.poll(() => page.locator('.viewer-video').evaluate(v => v.videoWidth)).toBe(640); await audit(page, tag('camera on'));
  await page.click('[data-action="shutter"]');
  await expect(page.locator('.viewer-box')).toHaveCount(3);
  await page.locator('.viewer-box[data-box="2"]').click(); await audit(page, tag('box check'));
  await page.click('[data-action="delete-box"]'); await expect(page.locator('[data-action="undo-box"]')).toBeVisible(); await audit(page, tag('box deleted'));
  await page.click('[data-action="looks-good"]');
  await expect(page.locator('.photo-row .card')).toHaveCount(2); await expect(page.locator('.card-next')).toBeVisible(); await audit(page, tag('photo kept, cards named'));
  await page.click('[data-action="stop-camera"]');
  await upload(page, DARK); await expect(page.locator('[data-action="use-anyway"]')).toBeVisible(); await audit(page, tag('dark photo'));
  await page.click('[data-action="retake"]');
  await upload(page, TWO_PARTS); await expect(page.locator('.viewer-box')).toHaveCount(2);
  expect(errs, 'console or page errors').toEqual([]);
}

async function cardStates(page, request, size, theme) {
  await reset(request);
  const errs = trackErrors(page);
  await page.setViewportSize(SIZES[size]);
  const tag = s => `${size} ${theme} ${s}`;
  await signIn(page, 'sorterA'); await setTheme(page, theme);
  await startBatch(page, 'U', {stay: true}); await scanLabel(page, 'a1');
  await expect(page.locator('.live-edge [data-slot="sync"]')).toHaveText(/^All changes synced/);
  await request.post('/__test/recognizer', {data: {next: ['sure', 'unsure', 'wanted', 'none']}});
  const chooser = page.waitForEvent('filechooser'); await page.click('[data-action="upload"]'); await (await chooser).setFiles(CHRIS);
  await page.click('[data-action="looks-good"]');
  await expect(page.locator('.card[data-card]')).toHaveCount(4); await audit(page, tag('cards named'));
  if (SHOTS) {
    const card = page.locator('.card-next');
    await card.screenshot({path: `${SHOTS}/${size}-${theme}-card-picture-mat.png`});
    await page.locator('.cards').evaluate(el => { el.dataset.picture = 'fill'; });
    await card.screenshot({path: `${SHOTS}/${size}-${theme}-card-picture-fill.png`});
    await page.locator('.cards').evaluate(el => { el.dataset.picture = 'mat'; });
  }
  // Forced answers go to crops in the order they reach the server, and up to 3 are named at once, so which box got
  // "sure" varies: find each card by what it is, and open it if it isn't the next card.
  const bringUp = async card => {
    const id = await card.getAttribute('data-card'); const big = page.locator(`.card-next[data-card="${id}"]`);
    if (!(await big.count())) await page.locator(`[data-card="${id}"] [data-action="expand"]`).click();
    await expect(big).toBeVisible(); return id;
  };
  const sure = await bringUp(page.locator('.card[data-state="pending"]', {hasText: 'Brick 2 x 4'}));
  await page.click(`.card-next[data-card="${sure}"] [data-action="approve"]`); await expect(page.locator(`.card-thin[data-card="${sure}"]`)).toBeVisible(); await audit(page, tag('card approved, check by hand next'));
  const hand = await bringUp(page.locator('.card[data-state="check_by_hand"]'));
  await page.click(`.card-next[data-card="${hand}"] [data-action="drop"]`); await expect(page.locator(`.card-thin[data-card="${hand}"]`)).toBeVisible(); await audit(page, tag('card dropped with undo'));
  await request.post('/__test/recognizer', {data: {next: Array(6).fill('error')}});
  await upload(page, TWO_PARTS); await page.click('[data-action="looks-good"]');
  await expect(page.locator('.card[data-state="error"]')).toHaveCount(2);
  // 4 boxes, plus one minifig search for the "none" box, plus 6 error tries.
  await expect.poll(async () => (await (await request.get('/__test/recognizer')).json()).seen.length, {timeout: 10000}).toBe(11);
  await page.locator('.card[data-state="error"] [data-action="expand"]').first().click();
  await expect(page.locator('[data-action="retry-identify"]')).toHaveCount(1, {timeout: 10000});
  await expect(async () => { await page.locator('.card-next').scrollIntoViewIfNeeded({timeout: 1000}); }).toPass(); await audit(page, tag('naming failed, retry'));
  expect(errs, 'console or page errors').toEqual([]);
}

async function finishStates(page, request, size, theme) {
  await reset(request);
  const errs = trackErrors(page);
  await page.setViewportSize(SIZES[size]);
  const tag = s => `${size} ${theme} ${s}`;
  await signIn(page, 'sorterA'); await setTheme(page, theme);
  const id = await startBatch(page, 'U', {stay: true}); await scanLabel(page, 'a1');
  await expect(page.locator('.live-edge [data-slot="sync"]')).toHaveText(/^All changes synced/);
  await request.post('/__test/recognizer', {data: {next: ['sure', 'low']}});
  await upload(page, SAME_COLOR); await page.click('[data-action="looks-good"]');
  await expect(page.locator('[data-action="next-hand"]')).toBeVisible(); await audit(page, tag('cards left, next card'));
  for (let i = 0; i < 2; i++) {
    const next = page.locator('.card-next'); await expect(next).toHaveCount(1);
    await next.locator(await next.locator('[data-action="approve"]').count() ? '[data-action="approve"]' : '[data-action="drop"]').click();
    await expect(page.locator('.card-thin')).toHaveCount(i + 1);
  }
  await expect(page.locator('[data-action="finish"]')).toBeVisible(); await audit(page, tag('all decided, finish'));
  await page.click('[data-action="finish"]');
  await expect(page.locator('#finished-h')).toHaveText('Batch finished'); await audit(page, tag('finished, sorter'));
  await signIn(page, 'admin'); await page.goto(`/scanner/batch?id=${id}`); await page.waitForSelector('body[data-ready="true"]');
  await expect(page.locator('[data-slot="team-value"]')).toBeVisible(); await audit(page, tag('finished, admin'));
  const dl = page.waitForEvent('download'); await page.click('[data-action="export-bsx"]'); await dl;
  await expect(page.locator('[data-slot="processed-ask"]')).toBeVisible(); await audit(page, tag('exported, processed ask'));
  await page.click('[data-action="mark-processed"]');
  await expect(page.locator('#finished-h')).toHaveText('Processed'); await audit(page, tag('processed'));
  expect(errs, 'console or page errors').toEqual([]);
}

test('axe 390 light: finish, export and Processed states', async ({page, request}) => { await finishStates(page, request, 390, 'light'); });
test('axe 390 dark: finish, export and Processed states', async ({page, request}) => { await finishStates(page, request, 390, 'dark'); });
test('axe 1280 light: finish, export and Processed states', async ({page, request}) => { await finishStates(page, request, 1280, 'light'); });
test('axe 1280 dark: finish, export and Processed states', async ({page, request}) => { await finishStates(page, request, 1280, 'dark'); });

test('axe 390 light: card states', async ({page, request}) => { await cardStates(page, request, 390, 'light'); });
test('axe 390 dark: card states', async ({page, request}) => { await cardStates(page, request, 390, 'dark'); });
test('axe 1280 light: card states', async ({page, request}) => { await cardStates(page, request, 1280, 'light'); });
test('axe 1280 dark: card states', async ({page, request}) => { await cardStates(page, request, 1280, 'dark'); });

test('axe 390 light: camera and box check states', async ({page, request}) => { await cameraStates(page, request, 390, 'light'); });
test('axe 390 dark: camera and box check states', async ({page, request}) => { await cameraStates(page, request, 390, 'dark'); });
test('axe 1280 light: camera and box check states', async ({page, request}) => { await cameraStates(page, request, 1280, 'light'); });
test('axe 1280 dark: camera and box check states', async ({page, request}) => { await cameraStates(page, request, 1280, 'dark'); });

test('axe 390 light: batch screen states', async ({page, request, browser, context}) => { await batchStates(page, request, browser, context, 390, 'light'); });
test('axe 390 dark: batch screen states', async ({page, request, browser, context}) => { await batchStates(page, request, browser, context, 390, 'dark'); });
test('axe 1280 light: batch screen states', async ({page, request, browser, context}) => { await batchStates(page, request, browser, context, 1280, 'light'); });
test('axe 1280 dark: batch screen states', async ({page, request, browser, context}) => { await batchStates(page, request, browser, context, 1280, 'dark'); });

test('axe 390 light: batch list states', async ({page, request, browser}) => { await allStates(page, request, browser, 390, 'light'); });
test('axe 390 dark: batch list states', async ({page, request, browser}) => { await allStates(page, request, browser, 390, 'dark'); });
test('axe 1280 light: batch list states', async ({page, request, browser}) => { await allStates(page, request, browser, 1280, 'light'); });
test('axe 1280 dark: batch list states', async ({page, request, browser}) => { await allStates(page, request, browser, 1280, 'dark'); });
