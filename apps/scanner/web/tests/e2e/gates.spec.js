// QA 7dec9a6f F1 and F2: the pending and no-store gates say the real state (read from GET /me, never from `need`), offer no
// pointless retry, and have Sign out (L-24 44 px targets, L-20 no dialogs). Signed out still shows Sign in again.
import {test, expect} from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import {signIn} from './helpers.js';
import {tapSizes} from './checks.js';

const GATES = [
  {who: 'pending', title: 'This account can\'t use the scanner yet', text: 'Ask an admin to give it scanner access'},
  {who: 'nostore', title: 'This account isn\'t linked to a store yet', text: 'Ask an admin to link your account to your store'},
];
const SIZES = {390: {width: 390, height: 844}, 1280: {width: 1280, height: 800}};

for (const g of GATES) for (const [size, vp] of Object.entries(SIZES)) {
  test(`${g.who} gate @${size}: real reason, no Try again, Sign out (48 px tall) on every scanner screen`, async ({page}) => {
    await page.setViewportSize(vp);
    await signIn(page, g.who);
    for (const path of ['/scanner/', '/scanner/new', '/scanner/finds', '/scanner/batch?id=bat_xxxxxxxxxxxx']) {
      await page.goto(path); await page.waitForSelector('body[data-ready="true"]');
      await expect(page.getByRole('heading', {name: g.title}), path).toBeVisible();
      await expect(page.locator('#gate-h').locator('..')).toContainText(g.text);
      await expect(page.getByText('Couldn\'t reach the scanner')).toHaveCount(0);
      await expect(page.locator('[data-action="reload-list"]')).toHaveCount(0);
      await expect(page.getByRole('dialog')).toHaveCount(0);
      const out = page.locator('[data-action="gate-sign-out"]');
      await expect(out).toBeVisible();
      const box = await out.boundingBox();
      expect(box.height, `${path} gate button height`).toBeGreaterThanOrEqual(48); expect(box.width).toBeGreaterThanOrEqual(44); // QA e5f80fb: 48 px
      await expect(page.locator('.topbar [data-action="sign-out"]')).toHaveCount(1); // the top bar has it too
    }
  });
}

test('gate Sign out signs out and goes to sign-in; a failed sign-out says so and stays', async ({page}) => {
  await signIn(page, 'nostore');
  let calls = 0;
  await page.route('**/api/v1/auth/sign-out', r => { calls++; return calls === 1
    ? r.fulfill({status: 500, contentType: 'application/problem+json', body: JSON.stringify({type: 'about:blank', title: 'Server error', status: 500, code: 'internal'})})
    : r.fulfill({status: 204}); });
  const out = page.locator('[data-action="gate-sign-out"]');
  await out.click();
  await expect(page.locator('[data-slot="gate-note"]')).toHaveText('Couldn\'t sign out: Server error (500).');
  await expect(out).toBeEnabled(); await expect(out).toHaveText('Sign out');
  await out.click();
  await page.waitForURL(u => new URL(u).pathname === '/scanner/sign-in');
  expect(calls).toBe(2);
});

test('pending Sign out works the same way', async ({page}) => {
  await signIn(page, 'pending');
  await page.route('**/api/v1/auth/sign-out', r => r.fulfill({status: 204}));
  await page.click('[data-action="gate-sign-out"]');
  await page.waitForURL(u => new URL(u).pathname === '/scanner/sign-in');
});

test('signed out is still its own gate (Sign in again), never the pending or no-store one', async ({page}) => {
  await signIn(page, 'nostore');
  await page.goto('/__test/sign-out'); await page.waitForSelector('body[data-ready="true"]');
  await expect(page.getByRole('heading', {name: 'You are signed out'})).toBeVisible();
  await expect(page.getByRole('link', {name: 'Sign in again'})).toBeVisible();
  await expect(page.locator('[data-action="gate-sign-out"]')).toHaveCount(0);
});

test('a store-linked sorter gets no gate', async ({page}) => {
  await signIn(page, 'sorterA');
  await expect(page.locator('#gate-h')).toHaveCount(0);
  await expect(page.locator('[data-action="start-new"]')).toBeVisible();
});

// QA e5f80fb: the 48 px gate buttons pass axe (WCAG 2.2 AA) and the tap check at 390 and 1280; a screenshot of each when SHOTS_DIR is set.
for (const g of GATES) for (const [size, vp] of Object.entries(SIZES)) {
  test(`${g.who} gate @${size}: zero axe findings, taps ok, button at least 48 px tall`, async ({page}) => {
    await page.setViewportSize(vp);
    await signIn(page, g.who);
    await expect(page.getByRole('heading', {name: g.title})).toBeVisible();
    const h = (await page.locator('[data-action="gate-sign-out"]').boundingBox()).height;
    expect(h).toBeGreaterThanOrEqual(48);
    await page.evaluate(() => document.activeElement?.blur());
    const {violations} = await new AxeBuilder({page}).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
    expect(violations.map(v => `${v.id}: ${v.nodes.map(n => n.target.join(' ')).join(', ')}`)).toEqual([]);
    expect(await tapSizes(page)).toEqual([]);
    if (process.env.SHOTS_DIR) await page.screenshot({path: `${process.env.SHOTS_DIR}/gate-${g.who}-${size}.png`, fullPage: true});
  });
}
