// Shared e2e helpers. Sign-in goes through the test-only local server route (tests/helpers/local-server.ts).
export async function reset(request) {
  const r = await request.post('/__test/reset');
  if (!r.ok()) throw new Error(`test reset failed: ${r.status()} ${await r.text()}`);
}
export async function signIn(page, who) {
  await page.goto(`/__test/sign-in?as=${who}&next=/scanner/`);
  await page.waitForSelector('body[data-ready="true"]');
}
/** Starts a batch on the New batch screen, waits for its batch screen, then (unless stay) goes back to the list. Returns the id. */
export async function startBatch(page, condition = 'U', {stay = false} = {}) {
  await page.goto('/scanner/new'); await page.waitForSelector('body[data-ready="true"]');
  if (condition === 'N') await page.getByRole('radio', {name: /^New/}).check();
  await page.click('[data-action="new-batch"]');
  await page.waitForURL(/\/scanner\/batch\?id=bat_/);
  await page.waitForSelector('body[data-ready="true"]');
  const id = new URL(page.url()).searchParams.get('id');
  if (!stay) { await page.goto('/scanner/'); await page.waitForSelector('body[data-ready="true"]'); }
  return id;
}
/** Opens a drawer on the batch screen by typing its label, like a barcode reader does (text, then Enter). */
export async function scanLabel(page, code) {
  await page.fill('#drawer-code', code);
  await page.press('#drawer-code', 'Enter');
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
