// Slice 6a: a minifig is one card with Keep as fig, Part out or Hold (Chris, Nov 23). Part out and Hold go to their own
// routes (the event log refuses them). A minifig card's own values show to everyone (Chris, Nov 29 9:16 PM; L-54); batch values
// stay team and admin only. Naming is the test recognizer's "fig" answer.
import {test, expect} from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import {reset, signIn, startBatch, scanLabel, trackErrors} from './helpers.js';
import {photo} from './photos.js';
import {tapSizes} from './checks.js';

const FIGS = {parts: [{x: 60, y: 220, w: 130, h: 140}, {x: 330, y: 220, w: 130, h: 140, color: '#2050b0'}, {x: 600, y: 220, w: 130, h: 140, color: '#208040'}]};
const ONE = {parts: [{x: 300, y: 200, w: 160, h: 160}]};
const sync = page => page.locator('.live-edge [data-slot="sync"]');
const cards = page => page.locator('.photo-row .card[data-card]');
const force = (request, next) => request.post('/__test/recognizer', {data: {next}});
const FIG_VALUES = 'As a fig: $4.50 · Parted out: $8.30 · Suggested: part out';
// Page text once the fig card's own value slots are removed. '' means no '$' is left anywhere else (L-40).
const moneyOutsideFigs = page => page.evaluate(() => {
  const b = document.body.cloneNode(true);
  for (const e of b.querySelectorAll('[data-slot="fig-values"], [data-slot="piece-value"]')) e.remove();
  return b.textContent.includes('$') ? b.textContent.replace(/\s+/g, ' ').trim() : '';
});
const FOUR = {parts: [{x: 40, y: 220, w: 130, h: 140}, {x: 230, y: 220, w: 130, h: 140, color: '#2050b0'}, {x: 420, y: 220, w: 130, h: 140, color: '#208040'}, {x: 610, y: 220, w: 130, h: 140, color: '#806020'}]};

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
const open = async (page, id) => { const b = page.locator(`[data-card="${id}"] [data-action="expand"]`); if (await b.count()) await b.click(); return page.locator(`.card-next[data-card="${id}"]`); };

let errs;
test.beforeEach(async ({page, request}) => { await reset(request); errs = trackErrors(page); });
test.afterEach(() => { expect(errs, 'console or page errors').toEqual([]); });

test('a minifig card: Keep as fig, Part out (its pieces appear under it) or Hold; offline refuses; a sorter sees the fig values', async ({page, request}) => {
  await ready(page);
  await force(request, ['fig', 'fig', 'fig']);
  await shoot(page, await photo(page, FIGS));
  await expect(cards(page)).toHaveCount(3);
  const ids = await cards(page).evaluateAll(els => els.map(e => e.dataset.card));
  const fig = page.locator(`.card-next[data-card="${ids[0]}"]`);
  await expect(fig.locator('.card-title')).toHaveText('cty0001 Town Figure (test)');
  await expect(fig.locator('[data-action="keep-fig"]')).toHaveText('Keep as fig');
  await expect(fig.locator('[data-action="part-out"]')).toHaveText('Part out');
  await expect(fig.locator('[data-action="hold-fig"]')).toHaveText('Hold: a piece is missing');
  await expect(fig.locator('[data-action="approve"], [data-action="set-aside"]')).toHaveCount(0);
  await expect(fig.locator('[data-slot="fig-values"]')).toHaveText(FIG_VALUES);
  await expect(page.locator('[data-slot="team-value"]')).toHaveCount(0);
  expect(await moneyOutsideFigs(page)).toEqual('');

  await page.context().setOffline(true);
  await fig.locator('[data-action="part-out"]').click();
  await expect(fig.locator('[data-slot="fig-status"]')).toHaveText('Parting out and holding need the server. Try again when you are back online.');
  await expect(cards(page)).toHaveCount(3);
  await page.context().setOffline(false);

  await fig.locator('[data-action="part-out"]').click();
  const parted = page.locator(`.card[data-card="${ids[0]}"]`);
  await expect(parted).toContainText('Parted out: its pieces are below');
  await expect(parted.locator('[data-action="undo"], [data-action="reopen"]')).toHaveCount(0);
  const pieces = page.locator('.card', {hasText: 'Piece of a parted-out fig'});
  await expect(pieces).toHaveCount(3);
  await expect(pieces.nth(0)).toContainText('973');
  await expect(pieces.nth(1)).toContainText('970c00');
  await expect(pieces.nth(2)).toContainText('3626');
  await expect(pieces.locator('.mat-label')).toHaveText(['Fig piece', 'Fig piece', 'Fig piece']);
  expect(await moneyOutsideFigs(page)).toEqual('');

  const held = await open(page, ids[1]);
  await held.locator('[data-action="hold-fig"]').click();
  await held.locator('[data-action="hold-unsure"]').click(); // a fig with known pieces asks which one first (L-56)
  await expect(page.locator(`.card[data-card="${ids[1]}"]`)).toContainText('Held: a piece is missing');
  const kept = await open(page, ids[2]);
  await kept.locator('[data-action="keep-fig"]').click();
  await expect(page.locator(`.card[data-card="${ids[2]}"]`)).toContainText('Kept as fig');
  await expect(page.locator(`[data-card="${ids[2]}"] [data-action="reopen"]`)).toHaveCount(1);
  await expect(sync(page)).toHaveText(/^All changes synced/);

  await page.reload(); await page.waitForSelector('body[data-ready="true"]');
  await expect(page.locator(`.card[data-card="${ids[0]}"]`)).toContainText('Parted out: its pieces are below');
  await expect(page.locator('.card', {hasText: 'Piece of a parted-out fig'})).toHaveCount(3);
  await expect(page.locator(`.card[data-card="${ids[1]}"]`)).toContainText('Held: a piece is missing');
  await expect(page.locator(`.card[data-card="${ids[2]}"]`)).toContainText('Kept as fig');
});

test('team and a sorter on the same batch both see the fig value, the part-out value and the suggestion', async ({page, request, browser}) => {
  const id = await ready(page);
  await force(request, ['fig']);
  await shoot(page, await photo(page, ONE));
  await expect(page.locator('[data-slot="fig-values"]')).toHaveText(FIG_VALUES);
  const ctx = await browser.newContext({baseURL: test.info().project.use.baseURL});
  const team = await ctx.newPage(); await signIn(team, 'team');
  await team.goto(`/scanner/batch?id=${id}`); await team.waitForSelector('body[data-ready="true"]');
  await expect(team.locator('[data-slot="fig-values"]')).toHaveText(FIG_VALUES);
  await expect(page.locator('[data-slot="team-value"]')).toHaveCount(0);
  await ctx.close();
});

test('axe: the minifig card at 390 and 1280', async ({page, request}) => {
  await ready(page);
  await force(request, ['fig']);
  await shoot(page, await photo(page, ONE));
  await expect(page.locator('[data-action="part-out"]')).toBeVisible();
  for (const [w, h] of [[1280, 800], [390, 844]]) {
    await page.setViewportSize({width: w, height: h});
    const {violations} = await new AxeBuilder({page}).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
    expect(violations.map(v => `${v.id}: ${v.nodes.map(n => n.target.join(' ')).join(', ')}`), String(w)).toEqual([]);
    expect(await tapSizes(page), String(w)).toEqual([]);
  }
});

// Slice 6c.1 (L-47, L-53): Undo part out puts the fig back together, only while none of its pieces is decided.
const pieceCards = page => page.locator('.card', {hasText: 'Piece of a parted-out fig'});
async function partedOut(page, request) {
  const id = await ready(page);
  await force(request, ['fig']);
  await shoot(page, await photo(page, ONE));
  await expect(cards(page)).toHaveCount(1);
  const fig = (await cards(page).evaluateAll(els => els.map(e => e.dataset.card)))[0];
  await page.locator(`.card-next[data-card="${fig}"] [data-action="part-out"]`).click();
  await expect(pieceCards(page)).toHaveCount(3);
  await expect(sync(page)).toHaveText(/^All changes synced/);
  return {id, fig, row: page.locator(`.card[data-card="${fig}"]`)};
}
async function backTogether(page, fig) {
  await expect(pieceCards(page)).toHaveCount(0);
  const big = page.locator(`.card-next[data-card="${fig}"]`);
  for (const [a, text] of [['keep-fig', 'Keep as fig'], ['part-out', 'Part out'], ['hold-fig', 'Hold: a piece is missing'], ['drop', 'Drop'], ['unknown', 'Unknown']]) await expect(big.locator(`[data-action="${a}"]`)).toHaveText(text);
}

test('Part out, then Undo part out: the pieces go, the fig is back with all its choices, and a reload and a second device agree', async ({page, request, browser}) => {
  const {id, fig, row} = await partedOut(page, request);
  await expect(row).toContainText('Parted out: its pieces are below');
  await expect(row.locator('[data-action="undo-part-out"]')).toHaveText('Undo part out');
  await page.context().setOffline(true);
  await row.locator('[data-action="undo-part-out"]').click();
  await expect(row.locator('[data-slot="fig-status"]')).toHaveText('Parting out and holding need the server. Try again when you are back online.');
  await expect(pieceCards(page)).toHaveCount(3);
  await page.context().setOffline(false);
  await row.locator('[data-action="undo-part-out"]').click();
  await backTogether(page, fig);
  await expect(page.locator(`#card-h-${fig}`)).toBeFocused();
  await expect(sync(page)).toHaveText(/^All changes synced/);
  await page.reload(); await page.waitForSelector('body[data-ready="true"]');
  await backTogether(page, fig);
  const ctx = await browser.newContext({baseURL: test.info().project.use.baseURL});
  const other = await ctx.newPage(); await signIn(other, 'sorterA');
  await other.goto(`/scanner/batch?id=${id}`); await other.waitForSelector('body[data-ready="true"]');
  await backTogether(other, fig);
  await ctx.close();
});

test('Undo part out is refused with a plain message while a piece is approved, and works after that piece is reopened', async ({page, request}) => {
  const {fig, row} = await partedOut(page, request);
  const ids = await pieceCards(page).evaluateAll(els => els.map(e => e.dataset.card));
  const [first] = ids; const all = page.locator(ids.map(i => `.card[data-card="${i}"]`).join(', '));
  await page.locator(`.card-next[data-card="${first}"] [data-action="approve"]`).click();
  await expect(page.locator(`[data-card="${first}"] [data-action="reopen"]`)).toHaveCount(1);
  await expect(sync(page)).toHaveText(/^All changes synced/);
  await row.locator('[data-action="undo-part-out"]').click();
  await expect(row.locator('[data-slot="fig-status"]')).toHaveText('Some of this fig\'s pieces are already decided (1 of 3 pieces). Reopen them first, then undo.');
  await expect(all).toHaveCount(3);
  await expect(row).toContainText('Parted out: its pieces are below');
  await page.locator(`[data-card="${first}"] [data-action="reopen"]`).click();
  await expect(sync(page)).toHaveText(/^All changes synced/);
  await row.locator('[data-action="undo-part-out"]').click();
  await backTogether(page, fig);
  await expect(all).toHaveCount(0);
});

test('axe and 44 px taps: the parted-out row with Undo part out at 390 and 1280', async ({page, request}) => {
  const {row} = await partedOut(page, request);
  await expect(row.locator('[data-action="undo-part-out"]')).toBeVisible();
  for (const [w, h] of [[1280, 800], [390, 844]]) {
    await page.setViewportSize({width: w, height: h});
    const {violations} = await new AxeBuilder({page}).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
    expect(violations.map(v => `${v.id}: ${v.nodes.map(n => n.target.join(' ')).join(', ')}`), String(w)).toEqual([]);
    expect(await tapSizes(page), String(w)).toEqual([]);
  }
});

// Slice 6c.2 (L-54, Chris Nov 29 9:15 and 9:16 PM): the piece list opens in place, with values for everyone, and writes nothing.
test('the piece list opens inline on a minifig card for a sorter with names, colors, qty, links and values, and opening it changes nothing', async ({page, request}) => {
  await ready(page);
  await force(request, ['fig']);
  await shoot(page, await photo(page, ONE));
  const fig = page.locator('.card-next');
  await expect(fig.locator('[data-action="fig-page"]')).toHaveAttribute('href', /[?&]M=cty0001$/);
  const toggle = fig.locator('[data-action="fig-pieces"]');
  await expect(toggle).toHaveText('Pieces in this fig (3)'); await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(sync(page)).toHaveText(/^All changes synced/);
  const writes = []; page.on('request', r => { if (r.method() !== 'GET') writes.push(r.url()); });
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true'); await expect(toggle).toBeFocused();
  const rows = fig.locator('.piece-row');
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0).locator('.piece-name')).toHaveText('973 Torso'); await expect(rows.nth(0).locator('.piece-meta')).toContainText('White · × 1');
  await expect(rows.nth(1).locator('.piece-name')).toHaveText('970c00 Hips and Legs'); await expect(rows.nth(1).locator('.piece-meta')).toContainText('Black · × 1');
  await expect(rows.nth(2).locator('.piece-name')).toHaveText('3626 Minifigure, Head'); await expect(rows.nth(2).locator('.piece-meta')).toContainText('Yellow · × 1');
  await expect(fig.locator('[data-slot="piece-value"]')).toHaveText(['$1.50', '$0.80', '$6.00']);
  expect(await moneyOutsideFigs(page)).toEqual('');
  await page.setViewportSize({width: 390, height: 844});
  const layout = await rows.nth(0).evaluate(el => {
    const sw = el.querySelector('.swatch').getBoundingClientRect();
    const name = el.querySelector('.piece-name').getBoundingClientRect();
    const meta = el.querySelector('.piece-meta').getBoundingClientRect();
    const cs = getComputedStyle(el.querySelector('.swatch'));
    return {metaLeft: meta.left, swatchRight: sw.right, swatchTop: sw.top, metaTop: meta.top, nameBottom: name.bottom, w: sw.width, h: sw.height, radius: parseFloat(cs.borderTopLeftRadius), border: parseFloat(cs.borderTopWidth)};
  });
  // At 390 the name has the row's full width on top; the swatch sits beside the color, qty and value line (Web Boss, Nov 30).
  expect(layout.metaLeft).toBeGreaterThanOrEqual(layout.swatchRight - 1);
  expect(layout.swatchTop).toBeGreaterThanOrEqual(layout.nameBottom - 1);
  expect(layout.metaTop).toBeGreaterThanOrEqual(layout.nameBottom - 1);
  expect(Math.abs(layout.w - layout.h)).toBeLessThan(1);
  expect(layout.radius).toBeLessThan(8);
  expect(layout.border).toBeGreaterThan(0);
  await expect(fig.locator('[data-action="fig-piece-page"]')).toHaveCount(3);
  await expect(fig.locator('[data-action="fig-piece-page"]').nth(2)).toHaveAttribute('href', /[?&]P=3626$/);
  await expect(fig.locator('[data-slot="fig-values"]')).toHaveText(FIG_VALUES);
  await expect(fig.locator('[data-action="part-out"]')).toBeVisible(); await expect(fig).toHaveAttribute('data-state', 'pending');
  await toggle.click();
  await expect(rows).toHaveCount(0);
  await expect(sync(page)).toHaveText(/^All changes synced/);
  expect(writes).toEqual([]);
});

test('team and a sorter see keep, part out, close and not-enough-data suggestions on the four test figs, and a fig with no known pieces offers no Part out', async ({page, request, browser}) => {
  const id = await ready(page);
  await force(request, ['figkeep', 'figcloseval', 'figmissing', 'fignopieces']);
  await shoot(page, await photo(page, FOUR));
  await expect(cards(page)).toHaveCount(4);
  const ids = await cards(page).evaluateAll(els => els.map(e => e.dataset.card));
  const want = ['As a fig: $12.00 · Parted out: $1.90 · Suggested: keep as fig', 'As a fig: $2.20 · Parted out: $2.40 · Suggested: part out (close: 2 pieces would be new lots)',
    'As a fig: $3.00 · Not enough value data to suggest.', 'As a fig: $5.00 · Not enough value data to suggest.'];
  const ctx = await browser.newContext({baseURL: test.info().project.use.baseURL});
  const team = await ctx.newPage(); await signIn(team, 'team');
  await team.goto(`/scanner/batch?id=${id}`); await team.waitForSelector('body[data-ready="true"]');
  for (const p of [page, team]) {
    for (const [i, cid] of ids.entries()) {
      const card = await open(p, cid);
      await expect(card.locator('[data-slot="fig-values"]'), `${i}`).toHaveText(want[i]);
    }
  }
  const none = await open(page, ids[3]);
  await expect(none.locator('[data-slot="no-pieces"]')).toHaveText('Piece list not known yet');
  await expect(none.locator('[data-action="part-out"], [data-action="fig-pieces"]')).toHaveCount(0);
  await expect(none.locator('[data-action="keep-fig"]')).toBeVisible();
  await ctx.close();
});

test('axe and 44 px taps: the open piece list at 390 and 1280', async ({page, request}) => {
  await ready(page);
  await force(request, ['fig']);
  await shoot(page, await photo(page, ONE));
  await page.locator('.card-next [data-action="fig-pieces"]').click();
  await expect(page.locator('.card-next .piece-row')).toHaveCount(3);
  for (const [w, h] of [[1280, 800], [390, 844]]) {
    await page.setViewportSize({width: w, height: h});
    const {violations} = await new AxeBuilder({page}).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
    expect(violations.map(v => `${v.id}: ${v.nodes.map(n => n.target.join(' ')).join(', ')}`), String(w)).toEqual([]);
    expect(await tapSizes(page), String(w)).toEqual([]);
  }
});
