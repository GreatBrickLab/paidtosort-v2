// Shared e2e helpers. Sign-in goes through the test-only local server route (tests/helpers/local-server.ts).
export async function reset(request) { await request.post('/__test/reset'); }
export async function signIn(page, who) {
  await page.goto(`/__test/sign-in?as=${who}&next=/scanner/`);
  await page.waitForSelector('body[data-ready="true"]');
}
export async function startBatch(page, condition = 'U') {
  if (condition === 'N') await page.getByLabel('New').check();
  await page.click('[data-action="new-batch"]');
  await page.locator('.batch-row-top .batch-name').waitFor();
  return page.locator('.batch-row-top').getAttribute('data-batch-id');
}
/** "MM-DD-YY" for today in Chicago, as the server names batches. */
export function chicagoDay(d = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {timeZone: 'America/Chicago', year: '2-digit', month: '2-digit', day: '2-digit'}).formatToParts(d).map(x => [x.type, x.value]));
  return `${p.month}-${p.day}-${p.year}`;
}
/** Page errors and console errors. A 401/403 the page asked for shows as "Failed to load resource" and is expected. */
export function trackErrors(page) {
  const errs = [];
  page.on('pageerror', e => errs.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errs.push(m.text()); });
  return errs;
}
