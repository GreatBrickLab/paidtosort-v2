// L-24: zero axe findings and 44 px taps at 390x844 and 1280x800, light and dark, in every batch-list state.
// Saves full-page screenshots to SHOTS_DIR when set (for the slice checklist); never committed.
import {test, expect} from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import {reset, signIn, startBatch, trackErrors} from './helpers.js';
import {tapSizes} from './checks.js';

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

test('axe 390 light: batch list states', async ({page, request, browser}) => { await allStates(page, request, browser, 390, 'light'); });
test('axe 390 dark: batch list states', async ({page, request, browser}) => { await allStates(page, request, browser, 390, 'dark'); });
test('axe 1280 light: batch list states', async ({page, request, browser}) => { await allStates(page, request, browser, 1280, 'light'); });
test('axe 1280 dark: batch list states', async ({page, request, browser}) => { await allStates(page, request, browser, 1280, 'dark'); });
