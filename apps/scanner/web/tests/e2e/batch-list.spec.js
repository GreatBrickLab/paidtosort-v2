// Slice 1: the batch list on the real scanner API (local server, fake verifier, in-memory D1). Titles are guards in LOCKED.md.
import {test, expect} from '@playwright/test';
import {readFileSync} from 'node:fs';
import {reset, signIn, startBatch, chicagoDay, trackErrors} from './helpers.js';
import {hitTest, renderedActions, duplicateActions, sidewaysOverflow} from './checks.js';

const LISTED = [...readFileSync(new URL('../../ACTIONS.md', import.meta.url), 'utf8').matchAll(/^\| `([\w-]+)` \|/gm)].map(m => m[1]);
let errs;
test.beforeEach(async ({page, request}) => { await reset(request); errs = trackErrors(page); });
test.afterEach(() => { expect(errs, 'console or page errors').toEqual([]); });

test('L-01 batch list first: start a batch, it is the open batch on top, reload keeps it', async ({page}) => {
  await signIn(page, 'sorterA');
  await expect(page.getByRole('heading', {level: 1})).toHaveText('Your batches');
  await expect(page.getByText('No other batches yet.')).toBeVisible();
  await page.click('[data-action="start-new"]');
  await expect(page).toHaveURL(/\/scanner\/new$/);
  await expect(page.getByRole('heading', {level: 1})).toHaveText('New batch');
  const id = await startBatch(page);
  expect(id).toMatch(/^bat_/);
  await expect(page.locator('.batch-row-top .status')).toHaveText('Open');
  await expect(page.locator('[data-action="start-new"]')).toHaveCount(0);
  await page.click('.batch-row-top [data-action="resume"]');
  await expect(page).toHaveURL(`/scanner/batch?id=${id}`);
  await page.goto('/scanner/');
  await page.reload(); await page.waitForSelector('body[data-ready="true"]');
  await expect(page.locator('.batch-row-top')).toHaveAttribute('data-batch-id', id);
  await expect(page.locator('.batch-row-top [data-slot="row-counts"]')).toHaveText(/^0 cards · 0 drawers · Used · Started [A-Z][a-z]{2} \d{1,2}, \d{4}$/);
  expect(await page.locator('main').innerText()).not.toMatch(/\$|value|price/i);
});

test('L-02 auto name is first name and Chicago date', async ({page}) => {
  await signIn(page, 'sorterA');
  await page.goto('/scanner/new'); await page.waitForSelector('body[data-ready="true"]');
  await expect(page.getByText(`like Sam ${chicagoDay()}`)).toBeVisible();
  await startBatch(page, 'N');
  await expect(page.locator('.batch-row-top .batch-name')).toHaveText(`Sam ${chicagoDay()}`);
  await expect(page.locator('.batch-row-top [data-slot="row-counts"]')).toContainText('New');
});

test('L-03 a second open batch is refused with a plain message', async ({page, context}) => {
  await signIn(page, 'sorterA');
  const other = await context.newPage();
  await other.goto('/scanner/new'); await other.waitForSelector('body[data-ready="true"]');
  const first = await startBatch(page);
  await other.click('[data-action="new-batch"]');
  await expect(other.getByRole('heading', {name: 'You already have an open batch'})).toBeFocused();
  await expect(other.getByText(/^Finish Sam .* before you start a new one\.$/)).toBeVisible();
  await expect(other.locator('[data-action="new-batch"]')).toHaveCount(0);
  await expect(other.locator('[data-action="resume"]')).toHaveAttribute('href', `/scanner/batch?id=${first}`);
  await page.goto('/scanner/new'); await page.waitForSelector('body[data-ready="true"]');
  await expect(page.getByRole('heading', {name: 'You already have an open batch'})).toBeVisible();
  await page.goto('/scanner/'); await page.waitForSelector('body[data-ready="true"]');
  await expect(page.locator('.batch-row')).toHaveCount(1);
});

test("L-13 sorter B cannot see sorter A's batch, in the list or by guessed id", async ({page, browser}) => {
  await signIn(page, 'sorterA');
  const id = await startBatch(page);
  const b = await browser.newContext({baseURL: test.info().project.use.baseURL});
  const pb = await b.newPage(); const errsB = trackErrors(pb);
  await signIn(pb, 'sorterB');
  await expect(pb.locator('.batch-row')).toHaveCount(0);
  await expect(pb.locator(`[data-batch-id="${id}"]`)).toHaveCount(0);
  const guess = await pb.request.get(`/api/v1/scanner/batches/${id}`);
  expect(guess.status()).toBe(404);
  const {request_id, ...answer} = await guess.json(); // the random request id may spell anything
  expect(JSON.stringify(answer)).not.toContain('Sam');
  const all = await pb.request.get('/api/v1/scanner/batches?owner=all');
  expect(all.status()).toBe(403);
  expect(errsB).toEqual([]);
  await b.close();
});

test('L-25 rename the open batch inline; reload keeps the new name', async ({page}) => {
  await signIn(page, 'sorterA');
  await startBatch(page);
  await page.click('.batch-row-top [data-action="rename"]');
  const input = page.getByLabel('New name');
  await expect(input).toBeFocused();
  await input.fill('');
  await page.click('[data-action="save-name"]');
  await expect(page.locator('.field-error')).toHaveText('Use 1 to 60 characters.');
  await expect(input).toHaveAttribute('aria-invalid', 'true');
  await input.fill('Garage bin 3');
  await page.click('[data-action="save-name"]');
  await expect(page.locator('.batch-row-top .batch-name')).toHaveText('Garage bin 3');
  await expect(page.locator('.batch-row-top [data-action="rename"]')).toBeFocused();
  await page.reload(); await page.waitForSelector('body[data-ready="true"]');
  await expect(page.locator('.batch-row-top .batch-name')).toHaveText('Garage bin 3');
  await page.click('.batch-row-top [data-action="rename"]');
  await page.click('[data-action="cancel-name"]');
  await expect(page.locator('[data-slot="rename-form"]')).toHaveCount(0);
});

test('L-26 signed out shows Sign in again, not a blank page or an empty list', async ({page}) => {
  await page.goto('/scanner/'); await page.waitForSelector('body[data-ready="true"]');
  await expect(page.getByRole('heading', {name: 'You are signed out'})).toBeVisible();
  await expect(page.getByRole('link', {name: 'Sign in again'})).toHaveAttribute('href', '/scanner/sign-in');
  await expect(page.locator('.batch-row, [data-action="start-new"]')).toHaveCount(0);
  await signIn(page, 'sorterA'); await startBatch(page);
  await page.goto('/__test/sign-out'); await page.waitForSelector('body[data-ready="true"]');
  await expect(page.getByRole('link', {name: 'Sign in again'})).toBeVisible();
  await expect(page.locator('.batch-row')).toHaveCount(0);
});

test('a pending account sees a plain no-access row', async ({page}) => {
  await signIn(page, 'pending');
  await expect(page.getByRole('heading', {name: 'This account can\'t use the scanner yet'})).toBeVisible();
  await expect(page.locator('[data-action="start-new"]')).toHaveCount(0);
});

test('an admin can switch to all sorters and sees the owner on each row', async ({page, browser}) => {
  const b = await browser.newContext({baseURL: test.info().project.use.baseURL});
  const pb = await b.newPage(); await signIn(pb, 'sorterB'); await startBatch(pb); await b.close();
  await signIn(page, 'admin');
  await expect(page.locator('.batch-row')).toHaveCount(0);
  await page.click('[data-action="filter-all"]');
  await expect(page.locator('[data-action="filter-all"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('heading', {name: 'All batches'})).toBeVisible();
  await expect(page.locator('.batch-row')).toHaveCount(1);
  await expect(page.locator('.batch-row .muted').first()).not.toHaveText('');
  await expect(page.locator('.batch-row [data-action="rename"]')).toHaveCount(0);
});

for (const width of [390, 1280]) {
  test(`T6/T7 nothing covers a control in any list state @${width}`, async ({page}) => {
    await page.setViewportSize({width, height: width === 390 ? 844 : 800});
    const states = [];
    await page.goto('/scanner/'); await page.waitForSelector('body[data-ready="true"]'); states.push(['signed out', await hitTest(page), await sidewaysOverflow(page)]);
    await signIn(page, 'sorterA'); states.push(['empty', await hitTest(page), await sidewaysOverflow(page)]);
    await startBatch(page); states.push(['open batch', await hitTest(page), await sidewaysOverflow(page)]);
    await page.click('.batch-row-top [data-action="rename"]'); states.push(['renaming', await hitTest(page), await sidewaysOverflow(page)]);
    for (const [name, covered, overflow] of states) { expect(covered, name).toEqual([]); expect(overflow, `${name} sideways scroll`).toBeLessThanOrEqual(0); }
  });
}

test('T3/T8 every page-level action is unique and listed', async ({page}) => {
  const seen = new Set();
  const check = async () => { expect(await duplicateActions(page)).toEqual([]); for (const a of await renderedActions(page)) seen.add(a); };
  await page.goto('/scanner/'); await page.waitForSelector('body[data-ready="true"]'); await check();
  await signIn(page, 'sorterA'); await check();
  await startBatch(page); await check();
  await page.click('.batch-row-top [data-action="rename"]'); await check();
  await signIn(page, 'admin'); await check();
  expect([...seen].filter(a => !LISTED.includes(a))).toEqual([]);
});
