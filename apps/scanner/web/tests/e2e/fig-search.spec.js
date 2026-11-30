// Slice 6a.1: a parts search that finds nothing (or a top score under 0.30) tries the minifig search once.
// The test recognizer answers in queue order, so the first answer is the parts search and the second is the fig search.
import {test, expect} from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import {reset, signIn, startBatch, scanLabel, trackErrors} from './helpers.js';
import {photo} from './photos.js';
import {tapSizes} from './checks.js';

const ONE = {parts: [{x: 300, y: 200, w: 160, h: 160}]};
const force = (request, next) => request.post('/__test/recognizer', {data: {next}});
const seen = async request => (await (await request.get('/__test/recognizer')).json()).seen;
const sync = page => page.locator('.live-edge [data-slot="sync"]');

async function ready(page) {
  await signIn(page, 'sorterA');
  await startBatch(page, 'U', {stay: true});
  await scanLabel(page, 'a1');
  await expect(sync(page)).toHaveText(/^All changes synced/);
}
async function shoot(page, file) {
  const chooser = page.waitForEvent('filechooser');
  await page.click('[data-action="upload"]');
  await (await chooser).setFiles(file);
  await expect(page.locator('[data-action="looks-good"]')).toBeEnabled();
  await page.click('[data-action="looks-good"]');
}

let errs;
test.beforeEach(async ({page, request}) => { await reset(request); errs = trackErrors(page); });
test.afterEach(() => { expect(errs, 'console or page errors').toEqual([]); });

// L-40 as narrowed (Chris, Nov 29 9:16 PM): a sorter sees money only in a minifig card's own values.
const moneyOutsideFigs = page => page.evaluate(() => {
  const b = document.body.cloneNode(true);
  for (const e of b.querySelectorAll('[data-slot="fig-values"], [data-slot="piece-value"]')) e.remove();
  return b.textContent.includes('$') ? b.textContent.replace(/\s+/g, ' ').trim() : '';
});

test('a parts search with no match tries the minifig search once, and a fig that clears the cutoff becomes the card', async ({page, request}) => {
  await ready(page);
  await force(request, ['none', 'fig']);
  await shoot(page, await photo(page, ONE));
  const card = page.locator('.card-next');
  await expect(card.locator('.card-title')).toHaveText('cty0001 Town Figure (test)');
  await expect(card).toHaveAttribute('data-state', 'pending');
  await expect(card.locator('[data-action="keep-fig"]')).toBeVisible();
  expect(await moneyOutsideFigs(page)).toEqual('');
  const calls = await seen(request);
  expect(calls).toHaveLength(2);
  expect(calls.map(c => c.kind)).toEqual(['part', 'fig']);
  expect(calls[1].bytes).toBe(calls[0].bytes);
  expect(calls[1]).toMatchObject({w: calls[0].w, h: calls[0].h});
});

test('a weak part, a low fig and two close figs: only a fig that clears the cutoff is kept, and the search does not run again', async ({page, request}) => {
  await ready(page);
  const file = await photo(page, ONE);
  await force(request, ['none', 'figlow']);
  await shoot(page, file);
  await expect(page.locator('.card-next[data-state="no_match"]')).toContainText('Naming found no match');
  await expect(page.locator('.card-next')).not.toContainText('cty0001');
  expect(await seen(request)).toHaveLength(2);
  await force(request, ['weak', 'fig']);
  await shoot(page, file);
  await expect(page.locator('.card', {hasText: 'cty0001'})).toHaveCount(1);
  await expect(page.locator('.card', {hasText: 'Brick 2 x 4'})).toHaveCount(0);
  expect(await seen(request)).toHaveLength(4);
  await force(request, ['none', 'figclose']);
  await shoot(page, file);
  await expect(page.locator('.card[data-state="no_match"]')).toHaveCount(2);
  expect(await seen(request)).toHaveLength(6);
  expect((await seen(request)).map(c => c.kind)).toEqual(['part', 'fig', 'part', 'fig', 'part', 'fig']);
});

test('This is a minifig re-names a part or a no-match box; a kept fig row has no color dot; a sorter sees values only on the fig card', async ({page, request}) => {
  await ready(page);
  const file = await photo(page, ONE);
  await force(request, ['sure']);
  await shoot(page, file);
  const part = page.locator('.card-next');
  await expect(part.locator('.card-title')).toHaveText('3001 Brick 2 x 4');
  await expect(part.locator('[data-action="name-as-fig"]')).toHaveText('This is a minifig');
  await force(request, ['fig']);
  await part.locator('[data-action="name-as-fig"]').click();
  await expect(part.locator('.card-title')).toHaveText('cty0001 Town Figure (test)');
  await part.locator('[data-action="keep-fig"]').click();
  const kept = page.locator('.card-thin', {hasText: 'Kept as fig'});
  await expect(kept).toBeVisible();
  await expect(kept.locator('.swatch')).toHaveCount(0);
  await force(request, ['sure']);
  await shoot(page, file);
  await page.locator('.card-next [data-action="approve"]').click();
  const approved = page.locator('.card-thin', {hasText: 'Approved'});
  await expect(approved.locator('.swatch')).toHaveCount(1);
  await force(request, ['none', 'figlow']);
  await shoot(page, file);
  const none = page.locator('.card-next[data-state="no_match"]');
  await expect(none.locator('[data-action="name-as-fig"]')).toBeVisible();
  await force(request, ['fig']);
  await none.locator('[data-action="name-as-fig"]').click();
  await expect(page.locator('.card-next .card-title')).toHaveText('cty0001 Town Figure (test)');
  expect(await moneyOutsideFigs(page)).toEqual('');
  await expect(sync(page)).toHaveText(/^All changes synced/);
});

test('axe: no match with This is a minifig, and the fig card, at 390 and 1280', async ({page, request}) => {
  await ready(page);
  await force(request, ['none', 'figlow']);
  await shoot(page, await photo(page, ONE));
  await expect(page.locator('[data-action="name-as-fig"]')).toBeVisible();
  const audit = async (w) => {
    await page.setViewportSize({width: w, height: w === 390 ? 844 : 800});
    const {violations} = await new AxeBuilder({page}).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
    expect(violations.map(v => `${v.id}: ${v.nodes.map(n => n.target.join(' ')).join(', ')}`), String(w)).toEqual([]);
    expect(await tapSizes(page), String(w)).toEqual([]);
  };
  for (const w of [1280, 390]) await audit(w);
  await force(request, ['fig']);
  await page.locator('[data-action="name-as-fig"]').click();
  await expect(page.locator('[data-action="keep-fig"]')).toBeVisible();
  for (const w of [1280, 390]) await audit(w);
});

test('no fig found keeps the part candidates', async ({page, request}) => {
  await ready(page);
  await force(request, ['unsure']);
  await shoot(page, await photo(page, ONE));
  const card = page.locator('.card-next');
  await expect(card).toHaveAttribute('data-state', 'check_by_hand');
  await expect(card.locator('[data-action="pick"]')).toHaveCount(2);
  const before = await card.innerText();
  await force(request, ['error']);
  await card.locator('[data-action="name-as-fig"]').click();
  await expect(card.locator('[data-slot="fig-status"]')).not.toBeEmpty();
  await expect(card).toHaveAttribute('data-state', 'check_by_hand');
  await expect(card.locator('[data-action="pick"]')).toHaveCount(2);
  await force(request, ['none']);
  await card.locator('[data-action="name-as-fig"]').click();
  await expect(card.locator('[data-slot="fig-status"]')).toHaveText('No minifig found. Pick a part, or drop it.');
  await expect(card).toHaveAttribute('data-state', 'check_by_hand');
  await expect(card.locator('[data-action="pick"]')).toHaveCount(2);
  await expect(card.locator('[data-action="drop"]')).toBeVisible();
  await expect(card.locator('[data-action="name-as-fig"]')).toHaveCount(0);
  expect(await card.innerText()).toContain((before.match(/3023|3024/) ?? [''])[0]);
  expect(await card.innerText()).not.toContain('No match');
  const calls = await seen(request);
  expect(calls.map(c => c.kind)).toEqual(['part', 'fig', 'fig']);
  await expect(page.locator('body')).not.toContainText('$');
  await expect(sync(page)).toHaveText(/^All changes synced/);
  await page.reload();
  const again = page.locator('.card', {hasText: /Plate 1 x 2|3023/}).first();
  await expect(again).toHaveAttribute('data-state', 'check_by_hand');
  await expect(again.locator('[data-action="pick"]')).toHaveCount(2);
  expect(await seen(request)).toHaveLength(3);
});

test('a confident minifig torso triggers one fig search: a fig above the cutoff becomes the card, a low fig leaves the part, a plain part makes no second call', async ({page, request}) => {
  await ready(page);
  const file = await photo(page, ONE);
  await force(request, ['torso', 'fig']);
  await shoot(page, file);
  const fig = page.locator('.card-next');
  await expect(fig.locator('.card-title')).toHaveText('cty0001 Town Figure (test)');
  await expect(fig.locator('[data-action="keep-fig"]')).toBeVisible();
  await expect(fig).not.toContainText('Torso with print');
  expect((await seen(request)).map(c => c.kind)).toEqual(['part', 'fig']);
  await force(request, ['torso', 'figlow']);
  await shoot(page, file);
  const part = page.locator('.card', {hasText: 'Torso with print'});
  await expect(part).toHaveCount(1);
  await expect(part).toContainText('973pb0001c01');
  await expect(part).toHaveAttribute('data-state', 'pending');
  await expect(page.locator('.card', {hasText: 'Town Figure'})).toHaveCount(1);
  expect((await seen(request)).map(c => c.kind)).toEqual(['part', 'fig', 'part', 'fig']);
  await force(request, ['sure', 'fig']);
  await shoot(page, file);
  await expect(page.locator('.card', {hasText: '3001 Brick 2 x 4'})).toHaveCount(1);
  await expect(page.locator('.card', {hasText: 'Town Figure'})).toHaveCount(1);
  expect(await seen(request)).toHaveLength(5);
  expect(await moneyOutsideFigs(page)).toEqual('');
  await expect(sync(page)).toHaveText(/^All changes synced/);
});

