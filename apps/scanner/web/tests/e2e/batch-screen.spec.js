// Slice 2: the New batch screen and the batch screen with drawer labels, on the real scanner API (local server).
// Titles are guards in LOCKED.md.
import {test, expect} from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import {reset, signIn, startBatch, scanLabel, trackErrors} from './helpers.js';
import {hitTest, duplicateActions, renderedActions, sidewaysOverflow} from './checks.js';
import {readFileSync} from 'node:fs';

const LISTED = [...readFileSync(new URL('../../ACTIONS.md', import.meta.url), 'utf8').matchAll(/^\| `([\w-]+)` \|/gm)].map(m => m[1]);
const dividers = page => page.locator('.divider').evaluateAll(els => els.map(e => e.dataset.drawer));
const sync = page => page.locator('.live-edge [data-slot="sync"]');
let errs;
test.beforeEach(async ({page, request}) => { await reset(request); errs = trackErrors(page); });
test.afterEach(() => { expect(errs, 'console or page errors').toEqual([]); });

test('NB the New batch screen asks Used or New, shows the name it will get and how a batch works', async ({page}) => {
  await signIn(page, 'sorterA');
  await page.click('[data-action="start-new"]'); await page.waitForSelector('body[data-ready="true"]');
  await expect(page.getByRole('radio', {name: /^Used/})).toBeChecked();
  await expect(page.getByRole('heading', {name: 'How a batch works'})).toBeVisible();
  await expect(page.locator('.steps li')).toHaveCount(3);
  await page.click('[data-action="back-to-batches"]');
  await expect(page).toHaveURL(/\/scanner\/$/);
});

test('T17 a new drawer is a divider: 3d shows 3D, the next label adds a divider, no drawer page', async ({page}) => {
  await signIn(page, 'sorterA');
  await startBatch(page, 'U', {stay: true});
  await expect(page.locator('[data-slot="next"]')).toHaveText('Scan or type the label of the first drawer.');
  await expect(page.locator('#drawer-code')).toBeFocused();
  const url = page.url();
  await scanLabel(page, '3d');
  await expect(page.locator('.divider-current')).toHaveAttribute('data-drawer', '3D');
  await expect(page.locator('[data-slot="status"]')).toHaveText('Drawer 3d started.');
  await expect(page.locator('#drawer-code')).toBeFocused();
  await expect(page.locator('#drawer-code')).toHaveValue('');
  await scanLabel(page, 'a-14');
  await expect.poll(() => dividers(page)).toEqual(['3D', 'A-14']);
  await expect(page.locator('.divider-current')).toHaveAttribute('data-drawer', 'A-14');
  await scanLabel(page, '3D');
  await expect.poll(() => dividers(page)).toEqual(['3D', 'A-14']);
  await expect(page.locator('[data-slot="status"]')).toHaveText('Back in drawer 3d.');
  await scanLabel(page, '3d');
  await expect(page.locator('[data-slot="status"]')).toHaveText('Drawer 3d is already open.');
  expect(page.url()).toBe(url);
  await expect(page.locator('[data-slot="next"]')).toContainText('Drawer 3d is open.');
  await expect(sync(page)).toHaveText(/^All changes synced/);
});

test('a label that cannot be a drawer code is refused in place, and nothing is sent', async ({page}) => {
  await signIn(page, 'sorterA');
  await startBatch(page, 'U', {stay: true});
  let posts = 0; page.on('request', r => { if (r.method() === 'POST' && r.url().includes('/events')) posts++; });
  await scanLabel(page, 'x'.repeat(129));
  await expect(page.locator('#drawer-err')).toHaveText('That location code is too long (128 characters at most).');
  await expect(page.locator('#drawer-code')).toHaveValue('x'.repeat(129));
  await expect(page.locator('#drawer-code')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#drawer-code')).toBeFocused();
  await expect(page.locator('.divider')).toHaveCount(0);
  expect(posts).toBe(0);
  await scanLabel(page, 'b1');
  await expect(page.locator('#drawer-err')).toBeHidden();
  await expect(page.locator('#drawer-code')).not.toHaveAttribute('aria-invalid', 'true');
});

test('T1 reload and a second device show the same drawers', async ({page, browser}) => {
  await signIn(page, 'sorterA');
  const id = await startBatch(page, 'U', {stay: true});
  for (const c of ['a1', 'a2', 'a3']) await scanLabel(page, c);
  await expect(sync(page)).toHaveText(/^All changes synced/);
  await page.reload(); await page.waitForSelector('body[data-ready="true"]');
  await expect.poll(() => dividers(page)).toEqual(['A1', 'A2', 'A3']);
  const ctx = await browser.newContext({baseURL: test.info().project.use.baseURL});
  const two = await ctx.newPage(); const errs2 = trackErrors(two);
  await signIn(two, 'sorterA');
  await two.click('[data-action="resume"]'); await two.waitForSelector('body[data-ready="true"]');
  expect(two.url()).toContain(id);
  await expect.poll(() => dividers(two)).toEqual(['A1', 'A2', 'A3']);
  await expect(two.locator('.divider-current')).toHaveAttribute('data-drawer', 'A3');
  await scanLabel(two, 'b9');
  await expect(page.locator('.divider[data-drawer="B9"]')).toBeVisible({timeout: 15000});
  await expect(page.locator('.divider-current')).toHaveAttribute('data-drawer', 'B9');
  expect(errs2).toEqual([]);
  await ctx.close();
});

test('T11 airplane mode: the label waits on this device, the line says N changes waiting, then synced', async ({page, context}) => {
  await signIn(page, 'sorterA');
  await startBatch(page, 'U', {stay: true});
  await context.setOffline(true);
  await scanLabel(page, 'c1'); await scanLabel(page, 'c2');
  await expect(page.locator('.divider')).toHaveCount(2);
  await expect(sync(page)).toHaveText('Offline · 2 changes waiting, kept on this device');
  await expect(page.locator('[data-slot="sync-top"]')).toHaveText('Offline · 2 changes waiting, kept on this device');
  await context.setOffline(false);
  await expect(sync(page)).toHaveText(/^All changes synced/);
  await page.reload(); await page.waitForSelector('body[data-ready="true"]');
  await expect.poll(() => dividers(page)).toEqual(['C1', 'C2']);
});

test('T11 server down: the change survives a reload on this device, then Try now sends it once', async ({page, browser}) => {
  await signIn(page, 'sorterA');
  await startBatch(page, 'U', {stay: true});
  await page.route('**/api/v1/scanner/batches/*/events', r => (r.request().method() === 'POST'
    ? r.fulfill({status: 503, contentType: 'application/problem+json', body: JSON.stringify({type: 'about:blank', title: 'The scanner is busy', status: 503, code: 'unavailable', request_id: 'req_test'})})
    : r.continue()));
  await scanLabel(page, 'd4');
  await expect(sync(page)).toHaveText('Not sent: The scanner is busy (503). · 1 change waiting');
  await page.reload(); await page.waitForSelector('body[data-ready="true"]');
  await expect(page.locator('.divider[data-drawer="D4"]')).toBeVisible();
  await expect(sync(page)).toContainText('1 change waiting');
  await page.unroute('**/api/v1/scanner/batches/*/events');
  await page.click('[data-action="retry-sync"]');
  await expect(sync(page)).toHaveText(/^All changes synced/);
  await expect(page.locator('[data-action="retry-sync"]')).toHaveCount(0);
  const ctx = await browser.newContext({baseURL: test.info().project.use.baseURL});
  const two = await ctx.newPage(); await signIn(two, 'sorterA');
  await two.click('[data-action="resume"]'); await two.waitForSelector('body[data-ready="true"]');
  await expect.poll(() => dividers(two)).toEqual(['D4']);
  await ctx.close();
});

test("another sorter's batch is not found by guessed link; a team member sees it read-only", async ({page, browser}) => {
  await signIn(page, 'sorterA');
  const id = await startBatch(page, 'U', {stay: true});
  await scanLabel(page, 'e1');
  await expect(sync(page)).toHaveText(/^All changes synced/);
  for (const [who, sees] of [['sorterB', 'missing'], ['team', 'read-only']]) {
    const ctx = await browser.newContext({baseURL: test.info().project.use.baseURL});
    const p = await ctx.newPage(); const e2 = trackErrors(p);
    await signIn(p, who);
    await p.goto(`/scanner/batch?id=${id}`); await p.waitForSelector('body[data-ready="true"]');
    if (sees === 'missing') {
      await expect(p.getByRole('heading', {name: 'We couldn\'t find that batch'})).toBeVisible();
      await expect(p.locator('.divider')).toHaveCount(0);
    } else {
      await expect(p.locator('[data-slot="next"]')).toHaveText('This is Sam\'s batch. Only they can add to it.');
      await expect(p.locator('[data-slot="drawer-form"]')).toBeHidden();
      await expect.poll(() => dividers(p)).toEqual(['E1']);
    }
    expect(e2).toEqual([]);
    await ctx.close();
  }
});

for (const width of [390, 1280]) {
  test(`T6/T7 nothing covers a control on the New batch and batch screens @${width}`, async ({page}) => {
    await page.setViewportSize({width, height: width === 390 ? 844 : 800});
    await signIn(page, 'sorterA');
    const states = [];
    await page.goto('/scanner/new'); await page.waitForSelector('body[data-ready="true"]'); states.push(['new batch', await hitTest(page), await sidewaysOverflow(page)]);
    await startBatch(page, 'U', {stay: true}); states.push(['empty batch', await hitTest(page), await sidewaysOverflow(page)]);
    await scanLabel(page, 'a-very-long-label-24ch'); await scanLabel(page, 'x'.repeat(129)); states.push(['drawers + error', await hitTest(page), await sidewaysOverflow(page)]);
    for (const [name, covered, overflow] of states) { expect(covered, name).toEqual([]); expect(overflow, `${name} sideways scroll`).toBeLessThanOrEqual(0); }
  });
}

test('T8 every action on the New batch and batch screens is unique and listed', async ({page, context}) => {
  const seen = new Set();
  const check = async () => { expect(await duplicateActions(page)).toEqual([]); for (const a of await renderedActions(page)) seen.add(a); };
  await signIn(page, 'sorterA');
  await page.goto('/scanner/new'); await page.waitForSelector('body[data-ready="true"]'); await check();
  await startBatch(page, 'U', {stay: true}); await check();
  await scanLabel(page, 'f1'); await check();
  await context.setOffline(true); await scanLabel(page, 'f2'); await check(); await context.setOffline(false);
  await page.goto('/scanner/new'); await page.waitForSelector('body[data-ready="true"]'); await check();
  await page.goto('/scanner/batch?id=bat_nope'); await page.waitForSelector('body[data-ready="true"]'); await check();
  expect([...seen].filter(a => !LISTED.includes(a))).toEqual([]);
  expect([...seen].sort()).toEqual(expect.arrayContaining(['back-to-batches', 'condition', 'new-batch', 'open-drawer', 'resume']));
});

test('LOCK drawer-code-no-silent-drop at 390: a bad location code shows an inline alert, keeps the typed text, stays on the batch, axe clean; a long code with punctuation opens as typed', async ({page}) => {
  await page.setViewportSize({width: 390, height: 844});
  await signIn(page, 'sorterA');
  const id = await startBatch(page, 'U', {stay: true});
  const url = page.url();
  const posts = []; page.on('request', r => { if (r.method() === 'POST' && r.url().includes('/events')) posts.push(r.url()); });
  await page.fill('#drawer-code', 'Shelf\t3 has a tab in it here');
  await page.press('#drawer-code', 'Enter');
  const err = page.getByRole('alert').filter({hasText: "That location code has a character that can't be used."});
  await expect(err).toBeVisible();
  await expect(page.locator('#drawer-code')).toHaveValue('Shelf\t3 has a tab in it here');
  expect(page.url()).toBe(url);
  expect(posts).toEqual([]);
  const {violations} = await new AxeBuilder({page}).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  expect(violations.map(v => v.id)).toEqual([]);
  const long = 'Test shelf 3/Row (A) & B+C, x:1 [bin] $2! @top *';
  await scanLabel(page, long);
  await expect(page.locator('#drawer-err')).toBeHidden();
  await expect.poll(() => dividers(page)).toEqual(['TEST SHELF 3/ROW (A) & B+C, X:1 [BIN] $2! @TOP *']);
  await expect(sync(page)).toHaveText(/^All changes synced/);
  await scanLabel(page, 'Q'.repeat(128)); // 128 characters with no space still fits the 390 screen
  await expect.poll(async () => (await dividers(page)).length).toBe(2);
  expect(await sidewaysOverflow(page)).toBe(0);
  await expect(sync(page)).toHaveText(/^All changes synced/);
  const drawers = await page.evaluate(async b => (await (await fetch(`/api/v1/scanner/batches/${b}/drawers`)).json()).data, id);
  expect(drawers.map(d => d.drawer_code_entered)).toEqual([long, 'Q'.repeat(128)]);
});

test('QA 66bd41c F1, N1, N2: the field and the headings show the code as typed; a new error clears the last started line', async ({page}) => {
  await page.setViewportSize({width: 390, height: 844});
  await signIn(page, 'sorterA');
  await startBatch(page, 'U', {stay: true});
  expect(await page.locator('#drawer-code').evaluate(el => getComputedStyle(el).textTransform)).toBe('none'); // F1
  await page.fill('#drawer-code', 'test-a1');
  await expect(page.locator('#drawer-code')).toHaveValue('test-a1');
  await page.press('#drawer-code', 'Enter');
  await expect(page.locator('[data-slot="status"]')).toHaveText('Drawer test-a1 started.');
  await expect(page.locator('.divider-current')).toHaveAttribute('data-drawer', 'TEST-A1'); // the key still matches
  await expect(page.locator('.divider-current .divider-name')).toHaveText('Drawer test-a1'); // N1: first spelling shown
  await scanLabel(page, 'TEST-A1');
  await expect(page.locator('[data-slot="status"]')).toHaveText('Drawer test-a1 is already open.');
  await expect.poll(() => dividers(page)).toEqual(['TEST-A1']);
  await expect(page.locator('[data-slot="next"]')).toContainText('Drawer test-a1 is open.');
  await page.fill('#drawer-code', 'Q'.repeat(129));
  await page.press('#drawer-code', 'Enter');
  await expect(page.getByRole('alert').filter({hasText: 'That location code is too long (128 characters at most).'})).toBeVisible();
  await expect(page.locator('[data-slot="status"]')).toHaveText(''); // N2: the old "started." line is gone
  await expect(sync(page)).toHaveText(/^All changes synced/);
});

