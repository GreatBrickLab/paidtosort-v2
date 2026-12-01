// The sign-in page's preview-host rule must be the server's rule exactly (A&S preview-auth.ts PREVIEW_HOST_RE, L-67).
import {describe, it, expect} from 'vitest';
import {readFileSync} from 'node:fs';
import {PREVIEW_HOST_RE, isPreviewHost} from '../../../../../public/scanner/js/preview-host.js';
import {PREVIEW_HOST_RE as SERVER_RE} from '../../../src/platform/preview-auth';

describe('isPreviewHost', () => {
  it('is the same pattern as the server', () => {
    expect(PREVIEW_HOST_RE.source).toBe(SERVER_RE.source);
    expect(PREVIEW_HOST_RE.flags).toBe(SERVER_RE.flags);
  });
  it('accepts one-label preview hosts, any case', () => {
    for (const h of ['slice-4.pts-v2.pages.dev', 'a1b2c3d4.pts-v2.pages.dev', 'main.pts-v2.pages.dev', 'x.pts-v2.pages.dev', 'Main.PTS-V2.pages.dev', `${'a'.repeat(63)}.pts-v2.pages.dev`])
      expect(isPreviewHost(h), h).toBe(true);
  });
  it('refuses the bare production host, look-alikes, nested labels and anything else', () => {
    for (const h of ['pts-v2.pages.dev', 'evil-pts-v2.pages.dev', 'pts-v2.pages.dev.evil.com', 'x.pts-v2.pages.dev.evil.com', 'a.b.pts-v2.pages.dev',
      'x.pts-v2.pages.dev.', '.pts-v2.pages.dev', '-x.pts-v2.pages.dev', 'x-.pts-v2.pages.dev', 'x_y.pts-v2.pages.dev', 'x.pts-v2xpages.dev',
      'xpts-v2.pages.dev', `${'a'.repeat(64)}.pts-v2.pages.dev`, 'v2.paidtosort.com', 'localhost', '127.0.0.1', 'x.pts-v2.pages.dev:8788', '', ' x.pts-v2.pages.dev'])
      expect(isPreviewHost(h), h).toBe(false);
    for (const v of [undefined, null, 42, {}]) expect(isPreviewHost(v)).toBe(false);
  });
});

describe('sign-in page off preview', () => {
  it('checks the host before anything else runs, and returns with only the not-available heading', () => {
    const src = readFileSync(new URL('../../../../../public/scanner/js/pages/sign-in.js', import.meta.url), 'utf8');
    const body = src.slice(src.indexOf('export async function main('));
    const gate = body.indexOf('if (!isPreviewHost(host)) {');
    expect(gate).toBeGreaterThan(0);
    const block = body.slice(gate, body.indexOf('\n  }\n', gate));
    expect(block).toContain("put(clear(root), [h('h1', {tabindex: '-1'}, NOT_HERE)]);");
    expect(block).toContain('return;');
    expect(block).not.toMatch(/getMe|previewSignIn|signOut|fetch|form|input/);
    for (const call of ['getMe(', 'previewSignIn(', 'signOut(', "h('form'"]) expect(body.indexOf(call), call).toBeGreaterThan(gate);
    expect(src).toContain(`export const NOT_HERE = "Staff sign-in isn't available here yet";`);
  });
});
