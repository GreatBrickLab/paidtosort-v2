// A&S (#24): AUTH_MODE and PREVIEW_* switch on preview sign-in and the stand-in catalog. They are set per preview deployment by Web Boss,
// never in files in this repo, so no config, workflow or local-vars file may set them (comments that name them are fine).
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';

const ROOT = join(__dirname, '..', '..', '..');
const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8' }).split('\0').filter(Boolean);
const CONFIG = /(^|\/)(wrangler\.(toml|jsonc?)|\.dev\.vars[^/]*|\.env[^/]*|[^/]*\.ya?ml|[^/]*\.toml)$/;
const BAD = /\b(AUTH_MODE|PREVIEW_[A-Z0-9_]+)\b/;
const code = (f: string) => readFileSync(join(ROOT, f), 'utf8').split('\n').map((l) => (l.trimStart().startsWith('#') ? '' : l.replace(/\s#.*$/, ''))).join('\n');

describe('LOCK preview-switches-not-in-repo-config', () => {
  test('the guard sees wrangler.toml and the CI workflow', () => {
    expect(tracked).toContain('apps/scanner/wrangler.toml'); expect(tracked).toContain('.github/workflows/ci.yml');
  });
  test('no tracked config, workflow or vars file sets AUTH_MODE or PREVIEW_*', () => {
    const files = tracked.filter((f) => CONFIG.test(f) && !f.includes('node_modules/') && !f.endsWith('package-lock.json'));
    expect(files.length).toBeGreaterThan(1);
    expect(files.filter((f) => BAD.test(code(f)))).toEqual([]);
  });
  test('a .dev.vars file is never tracked, and one on this machine does not set them either', () => {
    expect(tracked.filter((f) => /(^|\/)\.dev\.vars/.test(f) && !f.endsWith('.example'))).toEqual([]);
    for (const f of ['.dev.vars', 'apps/scanner/.dev.vars', 'public/.dev.vars']) if (existsSync(join(ROOT, f))) expect(BAD.test(code(f)), f).toBe(false);
  });
  test('no package.json script sets AUTH_MODE or PREVIEW_*', () => {
    const pkgs = tracked.filter((f) => f.endsWith('package.json') && !f.includes('node_modules/'));
    expect(pkgs).toContain('apps/scanner/package.json');
    const hits = pkgs.filter((f) => Object.values(JSON.parse(readFileSync(join(ROOT, f), 'utf8')).scripts ?? {}).some((v) => BAD.test(String(v))));
    expect(hits).toEqual([]);
    expect(BAD.test('AUTH_MODE=preview wrangler pages dev')).toBe(true);
  });
  test('the comment-stripping works: a set line is caught, a comment is not', () => {
    const sample = '# AUTH_MODE="preview" note\n[vars]\nAUTH_MODE = "preview"\n';
    expect(sample.split('\n').filter((l) => !l.trimStart().startsWith('#') && BAD.test(l))).toEqual(['AUTH_MODE = "preview"']);
  });
});
