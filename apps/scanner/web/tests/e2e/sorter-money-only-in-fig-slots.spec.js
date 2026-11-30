// A&S PR #42 review, proposed LOCK (L-40 / L-54): after a part-out, a sorter's whole screen shows money only inside the
// fig card's own value slots. The narrowed e2e checks in fig-search.spec.js never part out, and minifigs.spec.js now
// checks only the team-value slot, so a '$' on part-out piece rows (or anywhere outside the fig slots after a part-out)
// passed the whole e2e suite (mutant C5). Put in apps/scanner/web/tests/e2e/ and add its title to L-40 in LOCKED.md.
import {test, expect} from '@playwright/test';
import {reset, signIn, startBatch, scanLabel, trackErrors} from './helpers.js';
import {photo} from './photos.js';

const TWO = {parts: [{x: 120, y: 220, w: 150, h: 150}, {x: 480, y: 220, w: 150, h: 150, color: '#2050b0'}]};
const sync = page => page.locator('.live-edge [data-slot="sync"]');
const cards = page => page.locator('.photo-row .card[data-card]');
const force = (request, next) => request.post('/__test/recognizer', {data: {next}});
const pieceCards = page => page.locator('.card', {hasText: 'Piece of a parted-out fig'});
// Text of the page with the two allowed fig value slots taken out; '' when no '$' is left anywhere.
const moneyOutsideFigs = page => page.evaluate(() => {
  const b = document.body.cloneNode(true);
  for (const e of b.querySelectorAll('[data-slot="fig-values"], [data-slot="piece-value"]')) e.remove();
  return b.textContent.includes('$') ? b.textContent.replace(/\s+/g, ' ').trim() : '';
});

let errs;
test.beforeEach(async ({page, request}) => { await reset(request); errs = trackErrors(page); });
test.afterEach(() => { expect(errs, 'console or page errors').toEqual([]); });

test('LOCK sorter-money-only-in-fig-slots: after a part-out, a sorter sees money only in the fig card value slots, never on piece rows or part cards', async ({page, request}) => {
  await signIn(page, 'sorterA');
  await startBatch(page, 'U', {stay: true});
  await scanLabel(page, 'a1'); await expect(sync(page)).toHaveText(/^All changes synced/);
  await force(request, ['fig', 'sure']);
  const chooser = page.waitForEvent('filechooser');
  await page.click('[data-action="upload"]');
  await (await chooser).setFiles(await photo(page, TWO));
  await expect(page.locator('[data-action="looks-good"]')).toBeEnabled();
  await page.click('[data-action="looks-good"]');
  await expect(cards(page)).toHaveCount(2);
  const fig = page.locator('.card-next', {hasText: 'Town Figure'});
  await fig.locator('[data-action="fig-pieces"]').click();
  await expect(fig.locator('[data-slot="piece-value"]')).toHaveCount(3);
  expect(await moneyOutsideFigs(page)).toEqual('');
  await fig.locator('[data-action="part-out"]').click();
  await expect(pieceCards(page)).toHaveCount(3);
  await expect(sync(page)).toHaveText(/^All changes synced/);
  expect(await moneyOutsideFigs(page)).toEqual('');
  // Each piece row, compact and expanded, and the part card carry no money at all.
  for (const id of await pieceCards(page).evaluateAll(els => els.map(e => e.dataset.card))) {
    const b = page.locator(`[data-card="${id}"] [data-action="expand"]`); if (await b.count()) await b.click();
    await expect(page.locator(`[data-card="${id}"]`).first()).not.toContainText('$');
    expect(await moneyOutsideFigs(page)).toEqual('');
  }
  await page.reload(); await page.waitForSelector('body[data-ready="true"]');
  await expect(pieceCards(page)).toHaveCount(3);
  expect(await moneyOutsideFigs(page)).toEqual('');
});
