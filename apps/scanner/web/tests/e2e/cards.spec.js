// Slice 4: crops to named cards. Naming is the local server's test recognizer (tests/helpers/switch-recognizer.ts): the free
// sample stand-in unless a test queues forced answers through /__test/recognizer. Titles are guards in LOCKED.md.
import {test, expect} from '@playwright/test';
import {reset, signIn, startBatch, scanLabel, trackErrors} from './helpers.js';
import {photo, TWO_PARTS} from './photos.js';
import {hitTest, duplicateActions, renderedActions, sidewaysOverflow, cardLayout} from './checks.js';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

const LISTED = [...readFileSync(new URL('../../ACTIONS.md', import.meta.url), 'utf8').matchAll(/^\| `([\w-]+)` \|/gm)].map(m => m[1]);
const CHRIS = fileURLToPath(new URL('../fixtures/chris-mat-4parts-20261128.jpg', import.meta.url));

const sync = page => page.locator('.live-edge [data-slot="sync"]');
const cards = page => page.locator('.photo-row .card[data-card]');
const next = page => page.locator('.card-next');
const force = (request, next) => request.post('/__test/recognizer', {data: {next}});
const seen = async request => (await (await request.get('/__test/recognizer')).json()).seen;

async function ready(page) {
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
const outboxRows = page => page.evaluate(() => new Promise((resolve, reject) => {
  const open = indexedDB.open('pts-scanner');
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const db = open.result; const all = [];
    const tx = db.transaction([...db.objectStoreNames], 'readonly');
    for (const name of db.objectStoreNames) tx.objectStore(name).getAll().onsuccess = e => all.push(...e.target.result.map(r => ({store: name, row: r})));
    tx.oncomplete = () => { db.close(); resolve(all.map(({store, row}) => ({store, json: JSON.stringify(row), blob: Object.values(row).some(v => v instanceof Blob || v instanceof ArrayBuffer)}))); };
  };
}));

let errs;
test.beforeEach(async ({page, request}) => { await reset(request); errs = trackErrors(page); });
test.afterEach(() => { expect(errs, 'console or page errors').toEqual([]); });

test("first real scan: Chris's 4-part photo becomes 4 named cards; one small crop per real box reaches the server, nothing image-like is stored, reload and a second device show the same cards", async ({page, request, browser}) => {
  const id = await ready(page);
  await shoot(page, CHRIS);
  await expect(cards(page)).toHaveCount(4);
  await expect(next(page)).toHaveCount(1);
  await expect(page.locator('.photo-row .card canvas')).toHaveCount(4);
  const crops = await seen(request);
  expect(crops).toHaveLength(4);
  for (const c of crops) { expect(c.bytes).toBeLessThanOrEqual(300 * 1024); expect(Math.max(c.w, c.h)).toBeLessThanOrEqual(1024); expect(Math.min(c.w, c.h)).toBeGreaterThan(0); }
  for (const r of await outboxRows(page)) { expect(r.blob, r.store).toBe(false); expect(r.json, r.store).not.toMatch(/data:image|base64|\/9j\//); expect(r.json.length, r.store).toBeLessThan(2048); }
  const titles = await cards(page).evaluateAll(els => els.map(e => e.dataset.state));
  for (const s of titles) expect(['pending', 'check_by_hand', 'no_match']).toContain(s);
  await expect(sync(page)).toHaveText(/^All changes synced/);
  await page.reload(); await page.waitForSelector('body[data-ready="true"]');
  await expect(cards(page)).toHaveCount(4);
  await expect(page.locator('.photo-row .card canvas')).toHaveCount(0);
  await expect(page.locator('.card-next .mat-none')).toHaveText('No picture on this device');
  const ctx = await browser.newContext({baseURL: test.info().project.use.baseURL});
  const two = await ctx.newPage(); await signIn(two, 'admin');
  await two.goto(`/scanner/batch?id=${id}`); await two.waitForSelector('body[data-ready="true"]');
  await expect(cards(two)).toHaveCount(4);
  await expect(two.locator('.card [data-action="approve"], .card [data-action="drop"]')).toHaveCount(0);
  await ctx.close();
});

test('deciding cards: qty -/+, color chips, Approve moves focus to the next card, Drop is instant with Undo, Reopen; all kept after a reload', async ({page, request}) => {
  await ready(page);
  await force(request, ['sure', 'sure']);
  await shoot(page, await photo(page, TWO_PARTS));
  await expect(cards(page)).toHaveCount(2);
  const [first, second] = await cards(page).evaluateAll(els => els.map(e => e.dataset.card));
  const card = page.locator(`.card-next[data-card="${first}"]`);
  await expect(card.locator('.card-title')).toHaveText('3001 Brick 2 x 4');
  await expect(card.locator('.badge')).toHaveCount(0); // a red crop is a sure guess for Red: no Check color (6d.1)
  await expect(card.locator('[data-action="color"]')).toHaveText(['Red', 'Blue', 'Black']); // the guess order for a red crop among the part's colors (6d.1)
  await expect(card.locator('[data-action="color"][aria-pressed="true"]')).toHaveText('Red');
  await expect(card.locator('[data-action="qty-minus"]')).toBeDisabled();
  await card.locator('[data-action="qty-plus"]').click();
  await expect(card.locator('.qty-n')).toHaveText('× 2');
  await expect(card.locator('[data-action="qty-plus"]')).toBeFocused();
  await card.locator('[data-action="color"]', {hasText: 'Black'}).click();
  await expect(card.locator('[data-action="color"][aria-pressed="true"]')).toHaveText('Black');
  await expect(card.locator('.badge')).toHaveText(['New lot']);
  await expect(card.locator('[data-action="part-page"]')).toHaveAttribute('href', 'https://www.bricklink.com/v2/catalog/catalogitem.page?P=3001');
  await expect(card.locator('[data-action="part-page"]')).toHaveAttribute('aria-label', 'Open part page');
  await expect(card.locator('[data-action="part-page"]')).toHaveText('↗');
  await card.locator('[data-action="approve"]').click();
  await expect(page.locator(`.card-thin[data-card="${first}"]`)).toContainText('Approved');
  await expect(page.locator(`#card-h-${second}`)).toBeFocused();
  await page.locator(`.card-next[data-card="${second}"] [data-action="drop"]`).click();
  await expect(page.locator(`.card-thin[data-card="${second}"]`)).toContainText('Dropped');
  await expect(next(page)).toHaveCount(0);
  await page.locator(`[data-card="${second}"] [data-action="undo"]`).click();
  await expect(page.locator(`.card-next[data-card="${second}"]`)).toBeVisible();
  await expect(sync(page)).toHaveText(/^All changes synced/);
  await page.reload(); await page.waitForSelector('body[data-ready="true"]');
  await expect(page.locator(`.card-thin[data-card="${first}"]`)).toContainText('× 2 · Approved · New lot');
  await expect(page.locator(`.card-next[data-card="${second}"]`)).toBeVisible();
  await page.locator(`[data-card="${first}"] [data-action="reopen"]`).click();
  await expect(page.locator(`.card-next[data-card="${first}"]`)).toBeVisible();
  await expect(page.locator(`.card-compact[data-card="${second}"]`)).toBeVisible();
  await page.locator(`.card-compact[data-card="${second}"] [data-action="expand"]`).click();
  await expect(page.locator(`.card-next[data-card="${second}"]`)).toBeVisible();
  await expect(page.locator(`#card-h-${second}`)).toBeFocused();
});

test('below the auto-pick cutoff the card still shows the top match, its % and "check"; never a hidden name', async ({page, request}) => {
  await ready(page);
  await force(request, ['low', 'unsure']);
  await shoot(page, await photo(page, TWO_PARTS));
  await expect(page.locator('.card[data-state="check_by_hand"]')).toHaveCount(2);
  // Naming answers arrive in either order, so each card is found by its part.
  const low = page.locator('.card[data-state="check_by_hand"]', {hasText: '3022'}); const close = page.locator('.card[data-state="check_by_hand"]', {hasText: '3023'});
  await expect(low).toContainText('3022 Plate 2 x 2 check'); await expect(low).toContainText('67% sure');
  await expect(close).toContainText('3023 Plate 1 x 2 check'); await expect(close).toContainText('74% sure');
  await expect(next(page).locator('[data-slot="card-state"]')).toHaveText("Naming isn't sure. Check it against the part, pick the right one below, or drop it.");
  await expect(page.locator('.card-compact[data-state="check_by_hand"]')).toContainText('% sure · Check by hand');
  if (await low.locator('[data-action="expand"]').count()) await low.locator('[data-action="expand"]').click();
  await page.locator('.card-next[data-state="check_by_hand"] [data-action="pick"]').first().click();
  await expect(page.locator('.card-next[data-state="pending"] .card-title')).toHaveText('3022 Plate 2 x 2');
});

test('a 200-character part name wraps cleanly on every card size at 390 px: no sideways scroll, nothing sticks out or overlaps', async ({page, request}) => {
  await page.setViewportSize({width: 390, height: 844});
  await ready(page);
  await force(request, ['longname', 'longname']);
  await shoot(page, await photo(page, TWO_PARTS));
  await expect(page.locator('.card[data-state="check_by_hand"]')).toHaveCount(2);
  const title = next(page).locator('.card-title');
  expect((await title.innerText()).replace(/ check$/, '').length).toBeGreaterThanOrEqual(200);
  const check = async label => {
    expect(await sidewaysOverflow(page), `${label}: sideways scroll`).toBe(0);
    expect(await cardLayout(page), label).toEqual([]);
    expect(await hitTest(page), label).toEqual([]);
  };
  await check('big and compact card');
  await next(page).locator('[data-action="pick"]').nth(1).click();
  await check('picked');
  await next(page).locator('[data-action="approve"]').click();
  await check('approved row');
});

test('check by hand, no match and Parts We Need: pick a guess to approve; no match can only be dropped or put with unknowns; a wanted part can only be set aside', async ({page, request}) => {
  await ready(page);
  await force(request, ['unsure', 'none']);
  await shoot(page, await photo(page, TWO_PARTS));
  await expect(cards(page)).toHaveCount(2);
  const hand = page.locator('.card[data-state="check_by_hand"]'); const none = page.locator('.card[data-state="no_match"]');
  if (await hand.locator('[data-action="expand"]').count()) await hand.locator('[data-action="expand"]').click();
  await expect(hand.locator('[data-action="pick"]')).toHaveCount(2);
  await expect(hand.locator('[data-action="approve"]')).toHaveCount(0);
  await hand.locator('[data-action="pick"]').nth(1).click();
  const picked = page.locator('.card-next[data-state="pending"]');
  await expect(picked.locator('.card-title')).toHaveText('3024 Plate 1 x 1');
  await expect(picked.locator('[data-action="approve"]')).toBeVisible();
  await picked.locator('[data-action="approve"]').click();
  await expect(none).toHaveClass(/card-next/);
  await expect(none.locator('[data-slot="card-state"]')).toHaveText('Naming found no match. Drop it, or put it with the unknowns.');
  await expect(none.locator('.card-actions [data-action]')).toHaveText(['This is a minifig', 'Drop', 'Unknown']);
  await none.locator('[data-action="unknown"]').click();
  await expect(page.locator('.card-thin[data-state="unknown"]')).toContainText('Unknown');
  await force(request, ['wanted', 'wanted']);
  await shoot(page, await photo(page, TWO_PARTS));
  await expect(cards(page)).toHaveCount(4);
  const wanted = next(page);
  await expect(wanted.locator('.card-title')).toHaveText('3005 Brick 1 x 1');
  await wanted.locator('[data-action="color"]', {hasText: 'Yellow'}).click();
  await expect(wanted.locator('.badge')).toHaveText(['Wanted']);
  await expect(wanted.locator('.card-actions [data-action]:not([data-action="part-page"])')).toHaveText(['Set aside']);
  await wanted.locator('[data-action="set-aside"]').click();
  await expect(page.locator('.card-thin[data-state="set_aside"]')).toHaveCount(1);
});

async function failsThenRetry(page, request, kind, status, why) {
  await ready(page);
  await force(request, Array(6).fill(kind));
  await shoot(page, await photo(page, TWO_PARTS));
  await expect(page.locator('.card[data-state="error"]')).toHaveCount(2);
  await expect(page.locator('.card[data-state="error"] [data-action="retry-identify"], .card[data-state="error"] [data-action="expand"]')).toHaveCount(2, {timeout: 10000});
  await expect.poll(async () => (await seen(request)).length).toBe(6);
  const err = next(page);
  await expect(err.locator('[data-slot="card-state"]')).toHaveText(`${why} (${status}). Try naming again`);
  await err.locator('[data-action="retry-identify"]').click();
  await expect(page.locator('.card[data-state="error"]')).toHaveCount(1);
  expect(await seen(request)).toHaveLength(7);
}
test('naming 502: retried after 1 s and 2 s, then stops with the real reason and Try naming again, which names it', async ({page, request}) => { await failsThenRetry(page, request, 'error', 502, 'Naming failed'); });
test('naming 504: retried after 1 s and 2 s, then stops with the real reason and Try naming again, which names it', async ({page, request}) => { await failsThenRetry(page, request, 'timeout', 504, 'Naming took too long'); });

test('naming busy (429 with Retry-After): the card says so and is named after the wait, without a click', async ({page, request}) => {
  await ready(page);
  await force(request, ['busy', 'busy']);
  await shoot(page, await photo(page, TWO_PARTS));
  await expect(next(page).locator('[data-slot="card-state"]')).toHaveText('Naming is busy right now (429). Trying again…');
  await expect(page.locator('.card[data-state="error"]')).toHaveCount(0, {timeout: 8000});
  expect(await seen(request)).toHaveLength(4);
});

for (const width of [390, 1280]) {
  test(`T16 card layout: picture as tall as the info, no overlaps, no gap over 14 px, nothing covers a control, every action listed @${width}`, async ({page, request}) => {
    await page.setViewportSize({width, height: width === 390 ? 844 : 800});
    await ready(page);
    await force(request, ['sure', 'unsure', 'wanted', 'none']);
    await shoot(page, CHRIS);
    await expect(cards(page)).toHaveCount(4);
    const check = async label => {
      expect(await cardLayout(page), label).toEqual([]);
      expect(await hitTest(page), label).toEqual([]);
      expect(await sidewaysOverflow(page), label).toBeLessThanOrEqual(0);
      expect(await duplicateActions(page), label).toEqual([]);
      expect((await renderedActions(page)).filter(a => !LISTED.includes(a)), label).toEqual([]);
    };
    await check('named');
    for (let i = 0; i < 4; i++) {
      const id = await next(page).getAttribute('data-card'); const n = page.locator(`.card-next[data-card="${id}"]`);
      if (await n.locator('[data-action="approve"]').count()) await n.locator('[data-action="approve"]').click();
      else await n.locator('[data-action="drop"], [data-action="set-aside"]').first().click();
      await expect(page.locator(`.card-thin[data-card="${id}"]`)).toBeVisible();
      await check(`decided ${i + 1}`);
    }
    await page.locator('.card-thin [data-action="undo"], .card-thin [data-action="reopen"]').first().click();
    await check('reopened');
  });
}

test('a minifig piece on Parts We Need is celebrated quietly, says don\'t put it in the drawer, and can only be set aside', async ({page, request}) => {
  await ready(page);
  await force(request, ['fighead', 'none']); // 3626 is a minifig component, so the parts answer is followed by one fig search
  await shoot(page, await photo(page, {parts: [{x: 300, y: 200, w: 160, h: 160}]}));
  const card = next(page);
  await expect(card.locator('.card-title')).toContainText('3626');
  await expect(card.locator('.card-title')).toContainText('Minifigure, Head');
  await expect(card.locator('.badge')).toHaveText(['Wanted']);
  await expect(card.locator('[data-slot="wanted-flag"]')).toHaveText("Wanted part found. Set it aside: don't put this in the drawer.");
  await expect(card.locator('.card-actions [data-action]:not([data-action="part-page"])')).toHaveText(['Set aside']);
  await expect(card.locator('[data-action="name-as-fig"], [data-action="approve"], [data-action="drop"]')).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText('ORD-TEST-1');
  await card.locator('[data-action="set-aside"]').click();
  await expect(sync(page)).toHaveText(/^All changes synced/);
  await expect(page.locator('.card-thin[data-state="set_aside"]')).toHaveCount(1);
});
