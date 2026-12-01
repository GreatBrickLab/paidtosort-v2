// QA e5f80fb follow-up: every call the screens make is a public 0.2.0 path with the trailing slash (Playwright request capture),
// never an old internal path. Finds calls /find/ for team (one call per tab), and a sorter on Finds makes no /find/ call.
// No screen calls /store/ or /badge/ yet: that is card-data v2 item 6 (the client switch), not built; see the PR body.
import {test, expect} from '@playwright/test';
import {readFileSync} from 'node:fs';
import {reset, signIn, startBatch, scanLabel} from './helpers.js';

const CONTRACT = JSON.parse(readFileSync(new URL('../../../contract/openapi.json', import.meta.url), 'utf8'));
const PUBLIC = Object.keys(CONTRACT.paths).map(p => new RegExp(`^/api/v1${p.replace(/\{[^}]+\}/g, '[^/]+')}$`));
const OLD = /\/scanner\/(batches|badges|finds|cards|exports|events)(\/|$)|\/scanner\/(me|store|badge|batch|find)$/;

function capture(page) {
  const seen = [];
  page.on('request', r => { const u = new URL(r.url()); if (u.pathname.startsWith('/api/v1/scanner')) seen.push({method: r.method(), path: u.pathname, query: u.search}); });
  return seen;
}
const settle = async page => { await page.waitForSelector('body[data-ready="true"]'); await page.waitForLoadState('networkidle'); };

test('team: list, new, a batch and all three Finds tabs call only public trailing-slash paths', async ({page, request}) => {
  await reset(request);
  await signIn(page, 'team');
  const seen = capture(page);
  await page.goto('/scanner/'); await settle(page);
  const id = await startBatch(page, 'U', {stay: true}); await settle(page);
  await scanLabel(page, 'a1'); await page.waitForLoadState('networkidle');
  await page.goto(`/scanner/batch?id=${id}`); await settle(page);
  await page.goto('/scanner/finds'); await settle(page);
  for (const t of ['wanted', 'completion']) { await page.click(`[data-action="finds-tab"][data-index="${t}"]`); await page.waitForLoadState('networkidle'); }
  expect(seen.length).toBeGreaterThan(5);
  for (const c of seen) {
    expect(c.path.endsWith('/'), `${c.method} ${c.path}`).toBe(true);
    expect(PUBLIC.some(re => re.test(c.path)), `${c.method} ${c.path} is in the public contract`).toBe(true);
    expect(OLD.test(c.path), `${c.method} ${c.path} is not an old path`).toBe(false);
  }
  const paths = new Set(seen.map(c => `${c.method} ${c.path}`));
  for (const want of ['GET /api/v1/scanner/me/', 'GET /api/v1/scanner/batch/', 'POST /api/v1/scanner/batch/', `GET /api/v1/scanner/batch/${id}/`, 'GET /api/v1/scanner/find/']) expect(paths, want).toContain(want);
  const finds = seen.filter(c => c.path === '/api/v1/scanner/find/').map(c => new URLSearchParams(c.query).get('type'));
  expect(new Set(finds)).toEqual(new Set(['HELD', 'PARTS_WE_NEED', 'FIG_COMPLETION']));
});

test('sorter: Finds is the closed panel and makes no /find/ call; nothing calls an old path', async ({page, request}) => {
  await reset(request);
  await signIn(page, 'sorterA');
  const seen = capture(page);
  await page.goto('/scanner/finds'); await settle(page);
  await expect(page.getByRole('heading', {name: 'Held figs is for the team'})).toBeVisible();
  expect(seen.filter(c => c.path.startsWith('/api/v1/scanner/find'))).toEqual([]);
  expect(seen.map(c => c.path)).toContain('/api/v1/scanner/me/');
  for (const c of seen) expect(OLD.test(c.path), c.path).toBe(false);
});
