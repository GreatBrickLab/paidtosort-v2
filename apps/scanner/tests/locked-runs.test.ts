// A&S proposed lock for PR #38 (not part of the PR). Goes in apps/scanner/tests/. Each part kills a structure mutant that survives at 8e813092:
//  1. a locked title kept only in a comment shaped like a call (line or block comment), with the real test renamed or removed
//  2. a locked test that is guarded off or never registered: if (false) test(...), or test(...) inside a never-called arrow
//  3. a locked test that skips or inverts itself from inside: the test context's skip call, or Playwright's fail marker
//  4. a runner config or script that stops running a locked file (vitest exclude, a Playwright grep or ignore, extra CLI args)
// Still not caught by any static check (review must catch): an early return or an empty body inside a locked test.
import { test, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = join(__dirname, '..'); // apps/scanner
const REPO = join(ROOT, '../..');
const read = (p: string) => readFileSync(p, 'utf8');
const walk = (d: string): string[] => readdirSync(d).flatMap((n) => { const p = join(d, n); return n === 'node_modules' ? [] : statSync(p).isDirectory() ? walk(p) : [p]; });
// Same comment stripper as structure.test.js (keeps '//' inside URLs and strings that start with a quote or colon).
const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
const locked = () => [...read(join(ROOT, 'web/LOCKED.md')).matchAll(/`(\w[\w.-]*\.(?:test|spec)\.[jt]s) › ([^`]+)`/g)].map((m) => [m[1], m[2]] as const);

test('LOCK locked-tests-registered: every locked title is a real call at the start of a line, outside comments, and no locked file skips, focuses or inverts anything from inside', () => {
  const files = [...walk(join(ROOT, 'web/tests')), ...walk(join(ROOT, 'tests'))];
  const names = locked();
  expect(names.length).toBeGreaterThan(20);
  const bad: string[] = [];
  for (const [file, title] of names) {
    const f = files.find((p) => p.endsWith(`/${file}`)); if (!f) { bad.push(`${file}: missing`); continue; }
    const raw = read(f).replace(/\\(['"])/g, '$1');
    const code = stripComments(raw);
    const at = code.indexOf(title); if (at < 0) { bad.push(`${file} › ${title}: only in a comment, or missing`); continue; }
    const lineStart = code.lastIndexOf('\n', at - 1) + 1;
    // The call must open its own line (optionally on the line before): this refuses `if (false) test(`, `const x = () => test(`, `x && test(`.
    const before = code.slice(code.lastIndexOf('\n', lineStart - 2) + 1, at);
    if (!/(?:^|\n)[ \t]*(?:test|it|describe)\(\s*(?:['"]|`[^`]*)$/.test(before)) bad.push(`${file} › ${title}: not a plain call at the start of a line`);
    if (/\b(?:describe|test|it|suite)\.(?:skip|only|todo|skipIf|runIf|fixme|fail|fails)\b|\bx(?:it|test|describe)\(|\.skip\(\s*\)/.test(raw)) bad.push(`${file}: skips, focuses or inverts a test`);
  }
  expect([...new Set(bad)]).toEqual([]);
});

test('LOCK locked-files-collected: the runner configs and CI scripts collect every locked file, with no exclude, grep or extra filter', () => {
  const vit = read(join(ROOT, 'vitest.config.ts'));
  expect(vit).not.toMatch(/\bexclude\b|\bfilter\b|testNamePattern|\ballowOnly\b/);
  expect(vit).toMatch(/include: \['tests\/\*\*\/\*\.test\.ts', 'web\/tests\/unit\/\*\*\/\*\.test\.js'\]/);
  const pw = read(join(ROOT, 'web/playwright.config.js'));
  expect(pw).not.toMatch(/\bgrep(?:Invert)?\b|\bforbidOnly:\s*false\b/);
  expect([...pw.matchAll(/testIgnore:\s*([^,}]+)/g)].map((m) => m[1].trim())).toEqual(['/shipped\\.spec\\.js/']);
  expect(pw).toMatch(/testDir: 'tests\/e2e'/);
  const scripts = JSON.parse(read(join(ROOT, 'package.json'))).scripts;
  expect(scripts.test).toBe('vitest run');
  expect(scripts.e2e).toBe('playwright test -c web/playwright.config.js');
  const ci = read(join(REPO, '.github/workflows/ci.yml'));
  expect(ci).toMatch(/run: npm test\s*$/m);
  expect(ci).toMatch(/run: npm run e2e\s*$/m);
  for (const [file] of locked()) {
    const f = [...walk(join(ROOT, 'web/tests')), ...walk(join(ROOT, 'tests'))].find((p) => p.endsWith(`/${file}`))!;
    const r = relative(ROOT, f);
    const collected = /^tests\/.+\.test\.ts$/.test(r) || /^web\/tests\/unit\/.+\.test\.js$/.test(r) || (/^web\/tests\/e2e\/.+\.spec\.js$/.test(r) && !/shipped\.spec\.js$/.test(r));
    expect(collected, `${r} is not collected by a CI runner`).toBe(true);
  }
});
