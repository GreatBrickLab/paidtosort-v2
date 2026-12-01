// QA eb24eee9 follow-ups: N4 (card meta items never break inside at 390), N5 (no empty space in the Next panel), and
// Sign out landing on the sign-in page, not the platform root. Axe with no rule filters at 390 and 1280; screenshots go to
// SHOTS_DIR when set (never committed).
import {test, expect} from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import {reset, signIn, startBatch, scanLabel, trackErrors} from './helpers.js';
import {tapSizes, sidewaysOverflow} from './checks.js';
import {photo, TWO_PARTS} from './photos.js';

const SIZES = {390: {width: 390, height: 844}, 1280: {width: 1280, height: 800}};
const SHOTS = process.env.SHOTS_DIR;

async function axeAll(page, label) {
  await page.evaluate(() => document.activeElement?.blur());
  const {violations} = await new AxeBuilder({page}).analyze(); // every rule, no tag or rule filter
  expect(violations.map(v => `${v.id}: ${v.nodes.map(n => n.target.join(' ')).join(', ')}`), label).toEqual([]);
  expect(await tapSizes(page), `${label} taps`).toEqual([]);
  expect(await sidewaysOverflow(page), `${label} sideways overflow`).toBe(0);
  if (SHOTS) await page.screenshot({path: `${SHOTS}/qa-eb24-${label.replace(/[^\w]+/g, '-')}.png`, fullPage: true});
}
async function batchWithCards(page) {
  await signIn(page, 'sorterA');
  const id = await startBatch(page, 'U', {stay: true});
  await scanLabel(page, 'test-01');
  await expect(page.locator('.live-edge [data-slot="sync"]')).toHaveText(/^All changes synced/);
  const chooser = page.waitForEvent('filechooser');
  await page.click('[data-action="upload"]');
  await (await chooser).setFiles(await photo(page, TWO_PARTS));
  await page.click('[data-action="looks-good"]');
  await expect(page.locator('.card-next')).toBeVisible();
  return id;
}
/** Rects per meta item: 1 means the item sits on one line (it never broke inside). */
const itemLines = page => page.$$eval('.card-next .card-where .nobreak', els => els.map(e => [e.textContent.replace(/\u00a0·$/, ''), e.getClientRects().length]));

for (const size of [390, 1280]) {
  test(`N4: the open card's meta line breaks only between items, never inside one, with no sideways scroll @${size}`, async ({page, request}) => {
    await reset(request); const errs = trackErrors(page);
    await page.setViewportSize(SIZES[size]);
    await batchWithCards(page);
    const where = page.locator('.card-next .card-where');
    await expect(where).toContainText('Drawer test-01');
    await expect(where).toContainText('× 1');
    const items = await itemLines(page);
    expect(items.map(([t]) => t)).toEqual(expect.arrayContaining(['Drawer test-01', '× 1']));
    for (const [t, n] of items) expect(n, `"${t}" on one line`).toBe(1);
    await axeAll(page, `${size} batch open card`);
    expect(errs).toEqual([]);
  });

  test(`N5: the read-only Next panel has no empty space; the owner's has no empty slot rows @${size}`, async ({page, browser, request}) => {
    await reset(request); const errs = trackErrors(page);
    await page.setViewportSize(SIZES[size]);
    const id = await batchWithCards(page);
    const empties = () => page.$$eval('.live-edge > *', els => els.filter(e => getComputedStyle(e).display !== 'none' && !e.classList.contains('status-line') && e.getBoundingClientRect().height === 0).length);
    expect(await empties(), 'owner: no zero-height rows').toBe(0);
    const team = await browser.newContext({baseURL: test.info().project.use.baseURL, viewport: SIZES[size]});
    const tp = await team.newPage(); const terrs = trackErrors(tp);
    await signIn(tp, 'team');
    await tp.goto(`/scanner/batch?id=${id}`); await tp.waitForSelector('body[data-ready="true"]');
    await expect(tp.locator('.live-edge [data-slot="next"]')).toHaveText(/Only they can add to it\./);
    await expect(tp.locator('.live-edge [data-slot="sync"]')).toHaveText(/^All changes synced/);
    // Between the sentence and the sync line there is one panel gap and nothing else (was ~60 px of empty space).
    const gap = await tp.evaluate(() => {
      const next = document.querySelector('.live-edge [data-slot="next"]').getBoundingClientRect();
      const sync = document.querySelector('.live-edge .sync-line').getBoundingClientRect();
      return Math.round(sync.top - next.bottom);
    });
    const panelGap = await tp.evaluate(() => parseFloat(getComputedStyle(document.querySelector('.live-edge')).rowGap));
    expect(gap).toBeLessThanOrEqual(panelGap + 1);
    await axeAll(tp, `${size} batch read-only next panel`);
    expect(terrs).toEqual([]); await team.close();
    expect(errs).toEqual([]);
  });

  test(`Sign out in the top bar lands on the sign-in page, not the platform root @${size}`, async ({page, request}) => {
    await reset(request);
    await page.setViewportSize(SIZES[size]);
    await signIn(page, 'sorterA');
    await page.route('**/api/v1/auth/sign-out', r => r.fulfill({status: 204}));
    await page.click('.topbar [data-action="sign-out"]');
    await page.waitForURL(u => new URL(u).pathname === '/scanner/sign-in');
    await page.waitForSelector('body[data-ready="true"]');
    // localhost is not a preview host, so the page says staff sign-in is not available (sign-in.spec.js covers both states).
    await expect(page.getByRole('heading', {level: 1, name: "Staff sign-in isn't available here yet"})).toBeVisible();
    await axeAll(page, `${size} sign-in after sign out`);
  });
}
