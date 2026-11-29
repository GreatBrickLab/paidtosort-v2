// The scanner's CSP is style-src 'self' (public/_headers) and stays that way: nothing may need an inline style.
// The one place script writes styles is the box editor, with CSSOM property writes (el.style.left = ...), which the CSP allows
// in every browser (checked in WebKit with web/tools/webkit-csp.mjs). WebKit's "Refused to apply a stylesheet" console warnings
// came from Playwright's screenshot helper, not from the app.
import {describe, it, expect} from 'vitest';
import {readFileSync, readdirSync, statSync} from 'node:fs';
import {join, relative} from 'node:path';

const REPO = new URL('../../../../../', import.meta.url).pathname;
const SITE = join(REPO, 'public/scanner');
const walk = d => readdirSync(d).flatMap(f => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : [p]; });
const files = walk(SITE); const rel = p => relative(REPO, p);
const htmlFiles = files.filter(f => f.endsWith('.html')); const jsFiles = files.filter(f => f.endsWith('.js'));
const strip = s => s.replace(/\/\*[\s\S]*?\*\/|(^|[^:'"`\\])\/\/.*$/gm, '$1');

describe('LOCK csp-no-inline-style', () => {
  it("the shipped CSP keeps style-src 'self' with no unsafe-inline, on the site and on /scanner/*", () => {
    const headers = readFileSync(join(REPO, 'public/_headers'), 'utf8');
    const csps = headers.split('\n').filter(l => l.trim().startsWith('Content-Security-Policy:'));
    expect(csps).toHaveLength(2);
    for (const l of csps) { expect(l).toMatch(/style-src 'self';/); expect(l).not.toMatch(/unsafe-inline|unsafe-eval|nonce-|sha\d+-/); }
  });
  it('no page has a <style> element or a style attribute', () => {
    expect(htmlFiles.length).toBeGreaterThan(3);
    for (const f of htmlFiles) expect(readFileSync(f, 'utf8'), rel(f)).not.toMatch(/<style[\s>]|\sstyle\s*=/i);
  });
  it('no script builds a style attribute, a <style> element or markup: only CSSOM writes, and only in the box editor', () => {
    // `{style:` and `, style:` are inline styles too. The one allowed lookalike is Intl.NumberFormat's {style: 'currency'} in team-value.js.
    const forbidden = /setAttribute\(\s*['"`]style|cssText|insertAdjacentHTML|innerHTML|outerHTML|createElement\(\s*['"`]style|adoptedStyleSheets|insertRule|new CSSStyleSheet|'style'\s*:|[{,]\s*style\s*:/;
    const currencyCall = /new Intl\.NumberFormat\(\s*'en-US'\s*,\s*\{\s*style:\s*'currency'\s*,\s*currency\s*\}/;
    expect('{style: "x"}').toMatch(forbidden); expect('fn(a, { color: 1, style: 2 })').toMatch(forbidden);
    expect("new Intl.NumberFormat('en-US', {style: 'currency', currency})".replace(currencyCall, 'new Intl.NumberFormat(')).not.toMatch(forbidden);
    for (const f of jsFiles) {
      let src = strip(readFileSync(f, 'utf8'));
      if (f.endsWith('ui/team-value.js')) { expect(src).toMatch(currencyCall); src = src.replace(currencyCall, 'new Intl.NumberFormat('); }
      expect(src, rel(f)).not.toMatch(forbidden);
      if (!f.endsWith('ui/box-editor.js')) expect(src, rel(f)).not.toMatch(/\.style\b(?!\s*:)/);
    }
  });
});
