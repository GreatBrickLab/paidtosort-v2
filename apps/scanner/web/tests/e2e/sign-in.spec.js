// SI: A&S's preview-only test sign-in page (HANDOFF 0005). The local server has no preview auth, so the two auth routes and
// /me are stood in for here with the answers the handoff note specifies. The key used is made up for the test.
// The page checks the host first (preview-host.js, the server's PREVIEW_HOST_RE): asHost serves the local site under a
// made-up host name, so the same page is tried on a preview host and on hosts that are not.
import {test, expect} from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import {trackErrors} from './helpers.js';
import {tapSizes} from './checks.js';

const KEY = `pts_test_${'ab'.repeat(32)}`;
const SIZES = {390: {width: 390, height: 844}, 1280: {width: 1280, height: 800}};
const problem = (status, code, title, headers = {}) => ({status, contentType: 'application/problem+json', headers,
  body: JSON.stringify({type: 'about:blank', title, status, code, request_id: 'req_test'})});

const PREVIEW = 'slice-1.pts-v2.pages.dev';
const LOCAL = 'http://localhost:4791';
/** Serves the local site as https://<host>/ (registered first, so the auth stand-ins below win for their routes). */
async function asHost(page, host) {
  await page.route(`https://${host}/**`, async r => {
    const u = new URL(r.request().url());
    // A request still loading when the test ends (the batch list opening) is let go quietly, not counted as a failure.
    try { await r.fulfill({response: await r.fetch({url: `${LOCAL}${u.pathname}${u.search}`})}); } catch { await r.abort().catch(() => {}); }
  });
}
/** Stands in for the preview auth routes; returns what the page sent. */
async function previewAuth(page, {answer = 'ok', host = PREVIEW} = {}) {
  await asHost(page, host);
  const s = {signedIn: false, signIns: [], signOuts: 0, authHeaders: [], sent: []};
  page.on('request', r => { if (/\/api\/v1\/auth\//.test(r.url())) s.sent.push(r.url()); });
  page.on('request', r => { if (r.headers().authorization) s.authHeaders.push(r.url()); });
  await page.route('**/api/v1/scanner/me', r => r.fulfill(s.signedIn
    ? {status: 200, contentType: 'application/json', body: JSON.stringify({user: {id: 'usr_sam_test', name: 'Sam', role: 'sorter'}, scopes: []})}
    : problem(401, 'unauthenticated', 'Sign in first')));
  await page.route('**/api/v1/auth/preview-sign-in', r => {
    s.signIns.push(r.request().postDataJSON());
    if (answer === 'bad') return r.fulfill(problem(401, 'api_key_invalid', 'Invalid key'));
    if (answer === 'off') return r.fulfill(problem(404, 'not_found', 'Not found'));
    if (answer === 'busy') return r.fulfill(problem(429, 'rate_limited', 'Too many requests', {'retry-after': '42'}));
    s.signedIn = true;
    return r.fulfill({status: 200, contentType: 'application/json', body: JSON.stringify({user: {id: 'usr_sam_test', name: 'Sam', role: 'sorter'}, expires_in_s: 28800})});
  });
  await page.route('**/api/v1/auth/sign-out', r => { s.signOuts++; s.signedIn = false; return r.fulfill({status: 204}); });
  return s;
}
const open = async (page, host = PREVIEW) => { await page.goto(`https://${host}/scanner/sign-in`); await page.waitForSelector('body[data-ready="true"]'); };
const NOT_HERE = "Staff sign-in isn't available here yet";
/** Everything the page could have kept: web storage, IndexedDB names, cookies readable by script, and the URL. */
const kept = page => page.evaluate(async () => ({local: JSON.stringify(localStorage), session: JSON.stringify(sessionStorage),
  idb: JSON.stringify(await indexedDB.databases()), cookie: document.cookie, url: location.href}));

let errs;
test.beforeEach(({page}) => { errs = trackErrors(page); });
test.afterEach(() => { expect(errs, 'console or page errors').toEqual([]); });

test('preview sign-in: the key is a password field, sent once as {key} (never as Authorization), never kept, then the batch list opens', async ({page}) => {
  const s = await previewAuth(page);
  await open(page);
  await expect(page.getByText('Preview test sign-in', {exact: true}).first()).toBeVisible();
  const field = page.getByRole('textbox', {name: 'Test key'});
  await expect(field).toHaveAttribute('type', 'password');
  await expect(field).toHaveAttribute('autocomplete', 'off');
  await expect(page.locator('form:has(#test-key)')).toHaveAttribute('method', 'post');
  await field.fill(KEY);
  await page.click('[data-action="preview-sign-in"]');
  await page.waitForURL(/\/scanner\/$/);
  expect(s.signIns).toEqual([{key: KEY}]);
  expect(s.authHeaders).toEqual([]);
  const left = await kept(page);
  for (const v of Object.values(left)) expect(v).not.toContain(KEY);
});

test('preview sign-in: a wrong key, sign-in switched off on this host, and too many tries each say so; the field is cleared', async ({page}) => {
  for (const [answer, text] of [['bad', 'That test key is not valid.'], ['off', 'Test sign-in is not available here.'], ['busy', 'Too many tries. Wait 42 seconds, then try again.']]) {
    await page.unrouteAll();
    await previewAuth(page, {answer});
    await open(page);
    await page.locator('#test-key').fill(KEY);
    await page.click('[data-action="preview-sign-in"]');
    await expect(page.getByRole('alert')).toHaveText(text);
    await expect(page.locator('#test-key')).toHaveValue('');
    await expect(page.locator('#test-key')).toBeFocused();
  }
});

test('preview sign-in: signed in, the page offers Sign out, which ends the session', async ({page}) => {
  const s = await previewAuth(page); s.signedIn = true;
  await open(page);
  await expect(page.getByRole('heading', {name: 'Signed in as Sam'})).toBeVisible();
  await page.click('[data-action="sign-out"]');
  await expect(page.getByRole('status')).toContainText('Signed out.');
  await expect(page.locator('#test-key')).toBeVisible();
  expect(s.signOuts).toBe(1);
});

for (const host of ['pts-v2.pages.dev', 'evil-pts-v2.pages.dev', 'a.b.pts-v2.pages.dev']) {
  test(`off preview (${host}): only "${NOT_HERE}", no key field or form, and no request to the sign-in endpoint`, async ({page}) => {
    const s = await previewAuth(page, {host});
    await open(page, host);
    await expect(page.getByRole('heading', {level: 1})).toHaveText(NOT_HERE);
    await expect(page.locator('input[type="password"], input, form, [data-action="preview-sign-in"]')).toHaveCount(0);
    await expect(page.locator('[data-slot="page"]')).toHaveText(NOT_HERE);
    await page.waitForTimeout(300);
    expect(s.sent).toEqual([]); expect(s.signIns).toEqual([]);
  });
}
test('off preview on the plain local host too: no password field and no sign-in request', async ({page}) => {
  const sent = []; page.on('request', r => { if (/\/api\/v1\/auth\//.test(r.url())) sent.push(r.url()); });
  await page.goto('/scanner/sign-in'); await page.waitForSelector('body[data-ready="true"]');
  await expect(page.getByRole('heading', {level: 1})).toHaveText(NOT_HERE);
  await expect(page.locator('input[type="password"]')).toHaveCount(0);
  expect(sent).toEqual([]);
});

for (const size of [390, 1280]) for (const theme of ['light', 'dark']) {
  test(`preview sign-in: no axe findings and 44 px taps @${size} ${theme}`, async ({page}) => {
    await page.setViewportSize(SIZES[size]); await page.emulateMedia({colorScheme: theme});
    const s = await previewAuth(page, {answer: 'bad'});
    const audit = async label => {
      await page.evaluate(() => document.activeElement?.blur());
      const {violations} = await new AxeBuilder({page}).analyze(); // every rule, no tag or rule filter
      expect(violations.map(v => `${v.id}: ${v.nodes.map(n => n.target.join(' ')).join(', ')}`), label).toEqual([]);
      expect(await tapSizes(page), `${label} taps`).toEqual([]);
      if (process.env.SHOTS_DIR) await page.screenshot({path: `${process.env.SHOTS_DIR}/sign-in-${size}-${theme}-${label}.png`, fullPage: true});
    };
    await open(page); await expect(page.locator('html')).toHaveAttribute('data-theme', theme); await audit('form');
    await page.locator('#test-key').fill(KEY); await page.click('[data-action="preview-sign-in"]');
    await expect(page.getByRole('alert')).toBeVisible(); await audit('wrong-key');
    s.signedIn = true; await open(page); await audit('signed-in');
    await page.unrouteAll(); await previewAuth(page, {host: 'pts-v2.pages.dev'}); await open(page, 'pts-v2.pages.dev');
    await expect(page.getByRole('heading', {level: 1})).toHaveText(NOT_HERE); await audit('not-available');
  });
}
