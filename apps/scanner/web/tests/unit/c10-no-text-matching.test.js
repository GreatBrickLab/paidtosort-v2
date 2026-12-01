// C10 (platform job P): screens decide on the HTTP status and the error body's field key only, never on the text of
// `detail` (DRF bodies have no machine code; the text may change). The text is only ever shown. Checked on every run.
import {describe, it, expect} from 'vitest';
import {readFileSync, readdirSync, statSync} from 'node:fs';
import {join, relative} from 'node:path';

const REPO = new URL('../../../../../', import.meta.url).pathname;
const JS = join(REPO, 'public/scanner/js');
const walk = d => readdirSync(d).flatMap(f => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : [p]; });
const strip = s => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
const FILES = walk(JS).filter(p => /\.m?js$/.test(p));

/** Ways code could branch on message text. `typeof x.detail === 'string'` is a type check and is allowed. */
const TEXT_MATCH = [
  /(?<!typeof\s+[\w.?]*)\b(?:detail|title)\s*(?:===|!==|==|!=)/,
  /(?:===|!==|==|!=)\s*[\w.?]*\b(?:detail|title)\b/,
  /\b(?:detail|title)\??\.(?:includes|startsWith|endsWith|match|matchAll|indexOf|lastIndexOf|search|localeCompare|toLowerCase|toUpperCase|trim)\s*\(/,
  /\.test\(\s*[\w.?]*\b(?:detail|title)\b/,
  /switch\s*\(\s*[\w.?]*\b(?:detail|title)\b/,
  /\[\s*[\w.?]*\b(?:detail|title)\s*\]/, // a lookup table keyed by the text
];

describe('C10: no client code matches on error message text', () => {
  it('no comparison, search, regex test, switch or lookup on `detail` or `title` in public/scanner/js', () => {
    const hits = [];
    for (const f of FILES) strip(readFileSync(f, 'utf8')).split('\n').forEach((line, i) => {
      if (TEXT_MATCH.some(re => re.test(line))) hits.push(`${relative(REPO, f)}:${i + 1}: ${line.trim().slice(0, 120)}`);
    });
    expect(hits).toEqual([]);
  });
  it('the check itself catches the patterns it is meant to', () => {
    const bad = ["if (r.detail === 'This batch has no cards') x();", "if (p.detail.includes('finished')) y();", "/no cards/.test(r.detail)", "switch (r.detail) {}", "MESSAGES[r.detail]"];
    for (const b of bad) expect(TEXT_MATCH.some(re => re.test(b)), b).toBe(true);
    for (const ok of ["if (typeof data.detail === 'string') return 1;", "say(r.detail);", "const t = r.detail || 'That didn\\'t work.';"]) expect(TEXT_MATCH.some(re => re.test(ok)), ok).toBe(false);
  });
});
