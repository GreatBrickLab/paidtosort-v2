// The scanner as shipped, under `wrangler pages dev public` with nothing injected: DenyAllVerifier refuses everyone,
// so the page must show the plain signed-out row and the API must answer with the standard problem shape.
import {test, expect} from '@playwright/test';
import {trackErrors} from './helpers.js';

test('shipped: the scanner page shows Sign in again, with no console errors', async ({page}) => {
  const errs = trackErrors(page);
  await page.goto('/scanner/'); await page.waitForSelector('body[data-ready="true"]');
  await expect(page.getByRole('heading', {name: 'You are signed out'})).toBeVisible();
  await expect(page.getByRole('link', {name: 'Sign in again'})).toBeVisible();
  await expect(page.locator('.batch-row, [data-action="new-batch"]')).toHaveCount(0);
  expect(errs).toEqual([]);
});

test('shipped: the API refuses with problem+json 401 unauthenticated and a Bearer challenge', async ({request}) => {
  const r = await request.get('/api/v1/scanner/me');
  expect(r.status()).toBe(401);
  expect(r.headers()['content-type']).toMatch(/^application\/problem\+json/);
  expect(r.headers()['www-authenticate']).toBe('Bearer realm="paidtosort"');
  const body = await r.json();
  expect(body.code).toBe('unauthenticated');
  expect(body.request_id).toBe(r.headers()['x-request-id']);
});
