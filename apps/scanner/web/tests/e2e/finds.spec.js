// Slice 6b: Held figs, the finds list Hold promised. Team and admin only. The find has no amount, so the page shows none.
import {test, expect} from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import {reset, signIn, startBatch, scanLabel, trackErrors} from './helpers.js';
import {photo} from './photos.js';
import {tapSizes, duplicateActions} from './checks.js';

const ONE = {parts: [{x: 300, y: 200, w: 160, h: 160}]};
const sync = page => page.locator('.live-edge [data-slot="sync"]');
const force = (request, next) => request.post('/__test/recognizer', {data: {next}});

async function shoot(page) {
  const chooser = page.waitForEvent('filechooser');
  await page.click('[data-action="upload"]');
  await (await chooser).setFiles(await photo(page, ONE));
  await expect(page.locator('[data-action="looks-good"]')).toBeEnabled();
  await page.click('[data-action="looks-good"]');
}
async function holdOne(page, request) {
  await signIn(page, 'sorterA');
  const id = await startBatch(page, 'U', {stay: true});
  await scanLabel(page, 'a1');
  await expect(sync(page)).toHaveText(/^All changes synced/);
  await force(request, ['fig']);
  await shoot(page);
  const card = page.locator('.photo-row .card[data-card]').first();
  const cid = await card.getAttribute('data-card');
  const expand = page.locator(`[data-card="${cid}"] [data-action="expand"]`);
  if (await expand.count()) await expand.click();
  await page.locator(`.card-next[data-card="${cid}"] [data-action="hold-fig"]`).click();
  await expect(page.locator(`.card[data-card="${cid}"]`)).toContainText('Held: a piece is missing');
  return id;
}
async function as(browser, who) {
  const ctx = await browser.newContext({baseURL: test.info().project.use.baseURL});
  const page = await ctx.newPage();
  const errs = trackErrors(page);
  await signIn(page, who);
  return {ctx, page, errs};
}

let errs;
test.beforeEach(async ({page, request}) => { await reset(request); errs = trackErrors(page); });
test.afterEach(() => { expect(errs, 'console or page errors').toEqual([]); });

test('a sorter sees no Held figs link and no list; team and admin see the held fig', async ({page, request, browser}) => {
  const empty = await as(browser, 'team');
  await empty.page.goto('/scanner/finds'); await empty.page.waitForSelector('body[data-ready="true"]');
  await expect(empty.page.getByText('No held figs.')).toBeVisible();
  await expect(empty.page.locator('body')).not.toContainText('$');
  await empty.ctx.close();

  const id = await holdOne(page, request);
  await page.goto('/scanner/'); await page.waitForSelector('body[data-ready="true"]');
  await expect(page.locator('[data-action="held-figs"]')).toHaveCount(0);
  const asked = [];
  page.on('request', r => { if (r.url().includes('/api/v1/scanner/finds')) asked.push(r.url()); });
  await page.goto('/scanner/finds'); await page.waitForSelector('body[data-ready="true"]');
  await expect(page.getByRole('heading', {name: 'Held figs is for the team'})).toBeVisible();
  await expect(page.getByText('This list is for the team and admins.')).toBeVisible();
  await expect(page.locator('.batch-row')).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText('Town Figure');
  await expect(page.locator('body')).not.toContainText('$');
  expect(asked).toEqual([]);

  for (const who of ['team', 'admin']) {
    const seen = await as(browser, who);
    await seen.page.goto('/scanner/'); await seen.page.waitForSelector('body[data-ready="true"]');
    await expect(seen.page.locator('[data-action="held-figs"]')).toHaveAttribute('href', '/scanner/finds');
    await seen.page.goto('/scanner/finds'); await seen.page.waitForSelector('body[data-ready="true"]');
    const row = seen.page.locator('.batch-row');
    await expect(row).toHaveCount(1);
    await expect(row).toContainText('cty0001');
    await expect(row).toContainText('Town Figure (test)');
    await expect(row).toContainText('Held: a piece is missing');
    await expect(row).toContainText('Drawer A1');
    await expect(row.locator('[data-action="open-find"]')).toHaveAttribute('href', `/scanner/batch?id=${id}`);
    await expect(seen.page.locator('body')).not.toContainText('$');
    expect(await duplicateActions(seen.page)).toEqual([]);
    await seen.page.click('[data-action="open-find"]');
    await expect(seen.page).toHaveURL(`/scanner/batch?id=${id}`);
    await expect(seen.page.getByText('Held: a piece is missing')).toBeVisible();
    expect(seen.errs).toEqual([]);
    await seen.ctx.close();
  }
});

test('axe: Held figs at 390 and 1280', async ({page, request, browser}) => {
  await holdOne(page, request);
  const team = await as(browser, 'team');
  await team.page.goto('/scanner/finds'); await team.page.waitForSelector('body[data-ready="true"]');
  await expect(team.page.locator('.batch-row')).toHaveCount(1);
  for (const [w, h] of [[1280, 800], [390, 844]]) {
    await team.page.setViewportSize({width: w, height: h});
    const {violations} = await new AxeBuilder({page: team.page}).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
    expect(violations.map(v => `${v.id}: ${v.nodes.map(n => n.target.join(' ')).join(', ')}`), String(w)).toEqual([]);
    expect(await tapSizes(team.page), String(w)).toEqual([]);
  }
  await page.goto('/scanner/finds'); await page.waitForSelector('body[data-ready="true"]');
  for (const [w, h] of [[1280, 800], [390, 844]]) {
    await page.setViewportSize({width: w, height: h});
    const {violations} = await new AxeBuilder({page}).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
    expect(violations.map(v => `${v.id}: ${v.nodes.map(n => n.target.join(' ')).join(', ')}`), `sorter ${w}`).toEqual([]);
    expect(await tapSizes(page), `sorter ${w}`).toEqual([]);
  }
  expect(team.errs).toEqual([]);
  await team.ctx.close();
});
