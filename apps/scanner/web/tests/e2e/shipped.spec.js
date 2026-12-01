// The scanner as shipped, under `wrangler pages dev public` with nothing injected: DenyAllVerifier refuses everyone,
// so the page must show the plain signed-out row and the API must answer with the standard problem shape.
import {test, expect} from '@playwright/test';
import {trackErrors} from './helpers.js';

test('shipped: the scanner page shows Sign in again, with no console errors', async ({page}) => {
  const errs = trackErrors(page);
  await page.goto('/scanner/'); await page.waitForSelector('body[data-ready="true"]');
  await expect(page.getByRole('heading', {name: 'You are signed out'})).toBeVisible();
  await expect(page.getByRole('link', {name: 'Sign in again'})).toBeVisible();
  await expect(page.locator('.batch-row, [data-action="start-new"]')).toHaveCount(0);
  for (const path of ['/scanner/new', '/scanner/batch?id=bat_test']) {
    await page.goto(path); await page.waitForSelector('body[data-ready="true"]');
    await expect(page.getByRole('link', {name: 'Sign in again'}), path).toBeVisible();
  }
  expect(errs).toEqual([]);
});

const SCANNER_CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; media-src 'self'; worker-src 'self'; font-src 'self'; manifest-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'";
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; font-src 'self'; manifest-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'";
test('shipped: _headers gives static pages the standard headers and COOP; camera, media and worker only on /scanner/, which is never indexed', async ({request}) => {
  for (const path of ['/', '/scanner/', '/scanner/new', '/scanner/batch', '/scanner/js/main.js']) {
    const h = (await request.get(path)).headers();
    const scanner = path.startsWith('/scanner/');
    expect(h['content-security-policy'], path).toBe(scanner ? SCANNER_CSP : CSP);
    expect(h['cross-origin-opener-policy'], path).toBe('same-origin');
    expect(h['x-frame-options'], path).toBe('DENY');
    expect(h['x-content-type-options'], path).toBe('nosniff');
    expect(h['strict-transport-security'], path).toBe('max-age=31536000; includeSubDomains');
    expect(h['referrer-policy'], path).toBe('strict-origin-when-cross-origin');
    expect(h['cross-origin-resource-policy'], path).toBe('same-origin');
    expect(h['permissions-policy'], path).toBe(`camera=(${scanner ? 'self' : ''}), microphone=(), geolocation=()`);
    expect(h['x-robots-tag'], path).toBe(scanner ? 'noindex' : undefined);
  }
  const api = (await request.get('/api/v1/scanner/me/')).headers();
  expect(api['permissions-policy']).toBe('camera=(), microphone=(), geolocation=()');
  expect(api['content-security-policy']).toBe("default-src 'none'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'");
});

test('shipped: the API refuses signed-out calls with the one DRF 403, JSON, and no WWW-Authenticate challenge', async ({request}) => {
  const r = await request.get('/api/v1/scanner/me/');
  expect(r.status()).toBe(403);
  expect(r.headers()['content-type']).toBe('application/json');
  expect(r.headers()['www-authenticate']).toBeUndefined();
  expect(r.headers()['x-request-id']).toMatch(/^req_/);
  expect(await r.text()).toBe('{"detail":"Authentication credentials were not provided."}');
  expect((await request.get('/api/v1/scanner/me')).status()).toBe(404); // the old path is gone
});

test('shipped: the platform home and docs pages load under the new CSP with no errors', async ({page}) => {
  const errs = trackErrors(page);
  for (const path of ['/', '/docs']) { await page.goto(path); await page.waitForLoadState('networkidle'); }
  expect(errs).toEqual([]);
});
