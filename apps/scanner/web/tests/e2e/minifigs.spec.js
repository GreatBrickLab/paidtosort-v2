// Slice 6a: a minifig is one card with Keep as fig, Part out or Hold (Chris, Nov 23). Part out and Hold go to their own
// routes (the event log refuses them). Values stay team and admin only. Naming is the test recognizer's "fig" answer.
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

test('a minifig card: Keep as fig, Part out (its pieces appear under it) or Hold; offline refuses; a sorter sees no values', async ({page, request}) => {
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
  await expect(fig.locator('[data-action="approve"], [data-action="set-aside"], [data-slot="fig-values"]')).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText('$');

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

  const held = await open(page, ids[1]);
  await held.locator('[data-action="hold-fig"]').click();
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

test('team sees the fig value, the part-out value and the suggestion; a sorter on the same batch does not', async ({page, request, browser}) => {
  const id = await ready(page);
  await force(request, ['fig']);
  await shoot(page, await photo(page, ONE));
  await expect(page.locator('[data-slot="fig-values"]')).toHaveCount(0);
  const ctx = await browser.newContext({baseURL: test.info().project.use.baseURL});
  const team = await ctx.newPage(); await signIn(team, 'team');
  await team.goto(`/scanner/batch?id=${id}`); await team.waitForSelector('body[data-ready="true"]');
  await expect(team.locator('[data-slot="fig-values"]')).toHaveText('As a fig: $4.50 · Parted out: $8.30 · Suggested: part out');
  await expect(page.locator('body')).not.toContainText('$');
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
