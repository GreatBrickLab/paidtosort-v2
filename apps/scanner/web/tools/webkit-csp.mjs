// Optional check, not in CI (WebKit needs system libraries: `sudo npx playwright install-deps webkit`, then `npx playwright install webkit`).
// Walks the scanner in WebKit under the shipped CSP and prints every console message. Expect none.
//   node web/tools/webkit-csp.mjs              the app only: list, new batch, batch, drawer, box editor
//   node web/tools/webkit-csp.mjs --screenshot  also takes screenshots, which shows where WebKit's "Refused to apply a stylesheet"
//                                               warnings come from: Playwright adds a <style> for each screenshot, and WebKit applies
//                                               the page's style-src to it (Chromium does not). Not our code; CSP stays as is.
import {spawn} from 'node:child_process';
import {webkit} from '@playwright/test';

const PORT = 4793; const BASE = `http://localhost:${PORT}`;
const server = spawn(process.execPath, ['--import', 'tsx', 'tests/helpers/local-server.ts', '--port', String(PORT)], {stdio: 'ignore'});
const up = async () => { for (let i = 0; i < 60; i++) { try { await fetch(`${BASE}/scanner/`); return; } catch { await new Promise(r => setTimeout(r, 500)); } } throw new Error('local server did not start'); };
let seen = [];
try {
  await up();
  // The session cookie is `__Secure-` and WebKit drops it on http, so the page's own API calls carry the same token as a Bearer header.
  const cookie = (await fetch(`${BASE}/__test/sign-in?as=sorterA`, {redirect: 'manual'})).headers.get('set-cookie').split(';')[0];
  const browser = await webkit.launch(); const page = await (await browser.newContext({baseURL: BASE})).newPage();
  await page.route('**/api/**', r => r.continue({headers: {...r.request().headers(), authorization: `Bearer ${cookie.split('=')[1]}`}}));
  page.on('console', m => seen.push(`${m.type()}: ${m.text()}`)); page.on('pageerror', e => seen.push(`pageerror: ${e.message}`));
  const ready = () => page.waitForSelector('body[data-ready="true"]');
  const shot = async () => { if (process.argv.includes('--screenshot')) await page.screenshot(); };
  await page.goto('/scanner/'); await ready(); await shot();
  await page.goto('/scanner/new'); await ready();
  await page.click('[data-action="new-batch"]'); await page.waitForURL(/batch\?id=bat_/); await ready();
  await page.fill('#drawer-code', 'a1'); await page.press('#drawer-code', 'Enter'); await page.waitForTimeout(500); await shot();
  // The box editor positions boxes with el.style (CSSOM), the one place the app writes styles from script.
  await page.evaluate(async () => {
    const {boxEditor} = await import('/scanner/js/ui/box-editor.js');
    const frame = Object.assign(document.createElement('canvas'), {width: 400, height: 300});
    const ed = boxEditor(frame, [{x: 20, y: 20, w: 80, h: 60}, {x: 200, y: 100, w: 90, h: 70}]);
    document.querySelector('main').append(Object.values(ed).find(v => v instanceof Node));
  });
  const boxes = await page.locator('.viewer-box').count(); await shot();
  console.log(`WebKit walked the scanner and drew ${boxes} boxes.`);
  await browser.close();
} finally { server.kill(); }
const style = seen.filter(m => /Refused to apply a stylesheet/.test(m));
console.log(seen.length ? seen.join('\n') : 'No console messages.');
if (!process.argv.includes('--screenshot') && seen.length) process.exitCode = 1;
else if (process.argv.includes('--screenshot')) console.log(`${style.length} "Refused to apply a stylesheet" warning(s), one per screenshot: Playwright's own style, not the app's.`);
