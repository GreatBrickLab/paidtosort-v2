// Slice 5: Finish at the live edge, the finished panel, admin export (BSX, CSV), Processed and reopen. Titles are guards in LOCKED.md.
import {test, expect} from '@playwright/test';
import {reset, signIn, startBatch, scanLabel, trackErrors} from './helpers.js';
import {photo, SAME_COLOR} from './photos.js';
import {duplicateActions, sidewaysOverflow} from './checks.js';
import {readFile} from 'node:fs/promises';

const API = '/api/v1/scanner';
const sync = page => page.locator('.live-edge [data-slot="sync"]');
const finishBtn = page => page.locator('[data-action="finish"]');
const force = (request, next) => request.post('/__test/recognizer', {data: {next}});
/** A write from inside the page (the server refuses writes that aren't same-origin). Returns {status, body}. */
const write = (page, path, data) => page.evaluate(async ({url, data}) => {
  const r = await fetch(url, {method: 'POST', credentials: 'same-origin', headers: {'idempotency-key': `e2e-${crypto.randomUUID()}`, ...(data ? {'content-type': 'application/json'} : {})}, body: data ? JSON.stringify(data) : undefined});
  return {status: r.status, body: await r.json().catch(() => null)};
}, {url: API + path, data});
const MONEY = /\$|\bvalue\b|\bprices?\b|\bUSD\b|\bcents?\b/i;

beforeEachReset();
function beforeEachReset() { test.beforeEach(async ({request}) => { await reset(request); }); }

async function ready(page) {
  await signIn(page, 'sorterA');
  const id = await startBatch(page, 'U', {stay: true});
  await scanLabel(page, 'a1'); await expect(sync(page)).toHaveText(/^All changes synced/);
  return id;
}
async function shoot(page) {
  const chooser = page.waitForEvent('filechooser');
  await page.click('[data-action="upload"]');
  await (await chooser).setFiles(await photo(page, SAME_COLOR));
  await page.click('[data-action="looks-good"]');
  await expect(page.locator('.photo-row .card[data-card]')).toHaveCount(2);
}
async function approveAll(page) {
  for (let i = 0; i < 2; i++) {
    const n = page.locator('.card-next [data-action="approve"]');
    await expect(n).toBeVisible(); await n.click();
  }
  await expect(page.locator('.card-next')).toHaveCount(0);
  await expect(sync(page)).toHaveText(/^All changes synced/);
}
async function finished(page, request) {
  const id = await ready(page);
  await force(request, ['sure', 'sure']); await shoot(page); await approveAll(page);
  await finishBtn(page).click();
  await expect(page.locator('#finished-h')).toHaveText('Batch finished');
  return id;
}
async function open(page, who, id) {
  await signIn(page, who); await page.goto(`/scanner/batch?id=${id}`); await page.waitForSelector('body[data-ready="true"]');
}

test('Finish is absent until there is a card and every card is decided; the server refuses with 409 no_cards or cards_undecided', async ({page, request}) => {
  const errs = trackErrors(page);
  const id = await ready(page);
  await expect(finishBtn(page)).toHaveCount(0);
  await expect(page.locator('[data-slot="finish"]')).toContainText('Finish shows up here once you have a card and every card is decided.');
  const empty = await write(page, `/batch/${id}/finish/`);
  expect(empty.status).toBe(409); expect(Object.keys(empty.body)).toEqual(['detail']); // detail only (no code in DRF bodies)
  await force(request, ['sure', 'sure']); await shoot(page);
  await expect(finishBtn(page)).toHaveCount(0);
  await expect(page.locator('[data-slot="finish"] [data-slot="left"]')).toHaveText('2 cards left.');
  await expect(sync(page)).toHaveText(/^All changes synced/);
  const early = await write(page, `/batch/${id}/finish/`);
  expect(early.status).toBe(409); expect(Object.keys(early.body)).toEqual(['card']); // cards_undecided is {"card": [...]}
  await page.locator('.card-next [data-action="approve"]').click();
  await expect(page.locator('[data-slot="left"]')).toHaveText('1 card left.');
  await expect(finishBtn(page)).toHaveCount(0);
  await page.locator('.card-next [data-action="drop"]').click();
  await expect(page.locator('[data-slot="finish"]')).toContainText('All 2 cards decided.');
  await expect(finishBtn(page)).toHaveCount(1);
  expect(await duplicateActions(page)).toEqual([]);
  expect(errs).toEqual([]);
});

test('exactly one Finish action exists, at the live edge', async ({page, request}) => {
  await ready(page);
  await force(request, ['sure', 'sure']); await shoot(page); await approveAll(page);
  await expect(page.locator('[data-action="finish"]')).toHaveCount(1);
  await expect(page.locator('.live-edge [data-action="finish"]')).toHaveCount(1);
  await expect(page.locator('.photo-row [data-action="finish"], [data-slot="head"] [data-action="finish"]')).toHaveCount(0);
});

test('Next card focuses the first undecided card heading without a route change', async ({page, request}) => {
  await ready(page);
  await force(request, ['sure', 'low']); await shoot(page);
  const ids = await page.locator('.photo-row .card[data-card]').evaluateAll(els => els.map(e => e.dataset.card));
  const url = page.url();
  await page.focus('#drawer-code');
  await page.click('[data-action="next-card"]');
  await expect.poll(() => page.evaluate(() => document.activeElement?.id)).toBe(`card-h-${ids[0]}`);
  await expect(page.locator(`.card-next[data-card="${ids[0]}"]`)).toBeVisible();
  expect(page.url()).toBe(url);
  const hand = await page.locator('.card[data-state="check_by_hand"]').getAttribute('data-card');
  await page.focus('#drawer-code');
  await page.click('[data-action="next-hand"]');
  await expect.poll(() => page.evaluate(() => document.activeElement?.id)).toBe(`card-h-${hand}`);
  await expect(page.locator(`.card-next[data-card="${hand}"]`)).toBeVisible();
  expect(page.url()).toBe(url);
});

test('a refused Finish moves focus to the first undecided card the server names, on the same page', async ({page, request}) => {
  await ready(page);
  await force(request, ['sure', 'sure']); await shoot(page); await approveAll(page);
  const first = await page.locator('.photo-row .card[data-card]').first().getAttribute('data-card');
  // Another device reopens a card; this screen still shows every card decided, so Finish is offered and the server says no.
  expect((await write(page, `/card/${first}/reopen/`)).status).toBe(200);
  const url = page.url();
  await finishBtn(page).click();
  await expect(page.locator('[data-slot="finish-status"]')).toHaveText('1 card still needs Approve, Drop, Set aside or Unknown.');
  await expect.poll(() => page.evaluate(() => document.activeElement?.id)).toBe(`card-h-${first}`);
  await expect(page.locator(`.card-next[data-card="${first}"]`)).toBeVisible();
  expect(page.url()).toBe(url);
});

test('a sorter finishes, sees the totals with no money anywhere and no export, gets 403 from the export route, and can reopen', async ({page, request}) => {
  const errs = trackErrors(page);
  const bodies = [];
  page.on('response', async r => { if (r.url().includes('/api/v1/scanner/') && r.request().method() !== 'OPTIONS') bodies.push(await r.text().catch(() => '')); });
  const id = await finished(page, request);
  await expect(page.locator('#finished-h')).toBeFocused();
  await expect(page.locator('[data-slot="finish-summary"]')).toContainText('2 parts in 1 lot, from 1 drawer');
  await expect(page.locator('[data-slot="team-value"]')).toHaveCount(0);
  expect(await page.locator('main, body').first().innerText()).not.toMatch(MONEY);
  expect(bodies.join('\n')).not.toMatch(/estimated_value_cents|estimatedValue|"currency"|"value_cents"/);
  await expect(page.locator('[data-action^="export-"], [data-action="mark-processed"]')).toHaveCount(0);
  await expect(page.locator('#drawer-code')).toBeHidden();
  const ex = await write(page, `/batch/${id}/export/`, {format: 'bsx'});
  expect(ex.status).toBe(403); expect(ex.body).toEqual({detail: 'You do not have permission to perform this action.'});
  await page.reload(); await page.waitForSelector('body[data-ready="true"]');
  await expect(page.locator('#finished-h')).toHaveText('Batch finished');
  expect(await page.locator('body').innerText()).not.toMatch(MONEY);
  await page.click('[data-action="reopen-batch"]');
  await expect(page.locator('h1 + .status')).toHaveText('Open');
  await expect(page.locator('[data-slot="finished"] section')).toHaveCount(0);
  await expect(page.locator('#drawer-code')).toBeFocused();
  await expect(finishBtn(page)).toHaveCount(1);
  expect(errs).toEqual([]);
});

test('an admin sees the value, downloads the inventory file and the spreadsheet (the same bytes every time), then marks it Processed', async ({page, request}) => {
  const errs = trackErrors(page);
  const id = await finished(page, request);
  await open(page, 'admin', id);
  await expect(page.locator('#finished-h')).toHaveText('Batch finished');
  await expect(page.locator('[data-slot="team-value"]')).toHaveText(/^Estimated value: \$\d+\.\d\d$/);
  await expect(page.locator('[data-action="reopen-batch"]')).toHaveCount(0);
  await expect(page.locator('[data-slot="processed-ask"]')).toHaveCount(0);
  const made = page.waitForResponse(r => r.url().endsWith(`/batch/${id}/export/`) && r.request().method() === 'POST');
  const dl = page.waitForEvent('download');
  await page.click('[data-action="export-bsx"]');
  const exp = await (await made).json();
  const file = await dl;
  expect(file.suggestedFilename()).toBe(exp.fileName);
  expect(exp.fileName).toMatch(/\.bsx$/);
  const bytes = await readFile(await file.path(), 'utf8');
  expect(bytes).toContain('<BrickStoreXML>');
  expect(bytes).toContain('<Remarks>a1</Remarks>'); // the code as typed (drawer-code widening, export as stored)
  expect(bytes).not.toMatch(/<Price>|<Cost>/);
  const again = await page.evaluate(async url => (await fetch(url, {credentials: 'same-origin'})).text(), exp.downloadUrl);
  expect(again).toBe(bytes);
  for (const headers of [{'sec-fetch-site': 'none'}, {referer: 'https://evil.example/'}]) {
    const outside = await page.request.get(exp.downloadUrl, {headers});
    expect(outside.status(), JSON.stringify(headers)).toBe(403); expect(Object.keys(await outside.json())).toEqual(['detail']); // fixed text, no code (N9)
  }
  await expect(page.locator('[data-slot="export-files"]')).toContainText(`Downloaded ${exp.fileName}: 1 lot.`);
  await expect(page.locator('[data-slot="processed-ask"]')).toContainText('Mark as Processed?');
  const csv = page.waitForEvent('download');
  await page.click('[data-action="export-csv"]');
  expect((await csv).suggestedFilename()).toMatch(/\.csv$/);
  await expect(page.locator('[data-slot="export-files"] li')).toHaveCount(2);
  await page.click('[data-action="processed-not-now"]');
  await expect(page.locator('[data-slot="processed-ask"]')).toHaveCount(0);
  await expect(page.locator('h1 + .status')).toHaveText('Finished');
  await page.reload(); await page.waitForSelector('body[data-ready="true"]');
  await page.click('[data-action="mark-processed"]');
  await expect(page.locator('#finished-h')).toHaveText('Processed');
  await expect(page.locator('h1 + .status')).toHaveText('Processed');
  expect(await sidewaysOverflow(page)).toBeLessThanOrEqual(0);
  await open(page, 'sorterA', id);
  await expect(page.locator('#finished-h')).toHaveText('Processed');
  await expect(page.locator('[data-action="reopen-batch"]')).toHaveCount(0);
  expect(await write(page, `/batch/${id}/reopen/`)).toMatchObject({status: 409, body: {detail: expect.any(String)}});
  expect(errs).toEqual([]);
});

test('team sees the value on a finished batch but has no export, no Processed and no reopen, and the server refuses its export', async ({page, request}) => {
  const errs = trackErrors(page);
  const id = await finished(page, request);
  await open(page, 'team', id);
  await expect(page.locator('#finished-h')).toHaveText('Batch finished');
  await expect(page.locator('[data-slot="finish-summary"]')).toContainText('2 parts in 1 lot, from 1 drawer');
  await expect(page.locator('[data-slot="team-value"]')).toHaveText(/^Estimated value: \$\d+\.\d\d$/);
  await expect(page.locator('[data-action^="export-"], [data-action="mark-processed"], [data-action="processed-not-now"], [data-action="reopen-batch"], [data-action="finish"]')).toHaveCount(0);
  await expect(page.locator('[data-slot="export"]')).toHaveCount(0);
  expect(await write(page, `/batch/${id}/export/`, {format: 'bsx'})).toMatchObject({status: 403});
  expect(await write(page, `/batch/${id}/processed/`)).toMatchObject({status: 403});
  expect(await write(page, `/batch/${id}/reopen/`)).toMatchObject({status: 403});
  expect(await duplicateActions(page)).toEqual([]);
  expect(errs).toEqual([]);
});

test('a failed download shows a plain message, not a silent failed file', async ({page, request}) => {
  const errs = trackErrors(page);
  const id = await finished(page, request);
  await open(page, 'admin', id);
  const downloads = []; page.on('download', d => downloads.push(d.suggestedFilename()));
  await page.route('**/api/v1/scanner/export/*/file/', r => r.fulfill({status: 403, contentType: 'application/json',
    body: JSON.stringify({detail: 'Open the batch in the scanner and download it from there.'})}));
  await page.click('[data-action="export-bsx"]');
  await expect(page.locator('[data-slot="finish-status"]')).toHaveText('The server refused the download. Reload this page, then download it again.');
  await page.route('**/api/v1/scanner/export/*/file/', r => r.fulfill({status: 502, contentType: 'text/html', body: '<html>bad gateway</html>'}));
  await page.click('[data-action="export-csv"]');
  await expect(page.locator('[data-slot="finish-status"]')).toHaveText(/^The download didn't work\. .*\(502\)\.$/);
  await expect(page.locator('[data-slot="export-files"]')).toHaveCount(0);
  await page.route('**/api/v1/scanner/export/*/file/', r => r.fulfill({status: 200, contentType: 'text/html', body: '<html>Sign in to the Wi-Fi</html>'}));
  await page.click('[data-action="export-bsx"]');
  await expect(page.locator('[data-slot="finish-status"]')).toHaveText(/^The download was not the inventory file/);
  await expect(page.locator('[data-slot="export-files"]')).toHaveCount(0);
  expect(downloads).toEqual([]);
  await page.unroute('**/api/v1/scanner/export/*/file/');
  const dl = page.waitForEvent('download');
  await page.click('[data-action="export-bsx"]');
  expect((await dl).suggestedFilename()).toMatch(/\.bsx$/);
  await expect(page.locator('[data-slot="finish-status"]')).toHaveCount(0);
  await expect(page.locator('[data-slot="export-files"] li')).toHaveCount(1);
  expect(errs).toEqual([]);
});
