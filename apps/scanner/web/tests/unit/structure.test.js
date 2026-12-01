// Structural guards: the v1 failures that came from how the code was organized, checked on every run.
import {describe, it, expect} from 'vitest';
import {readFileSync, readdirSync, statSync, existsSync} from 'node:fs';
import {join, relative} from 'node:path';
import {execFileSync} from 'node:child_process';

const REPO = new URL('../../../../../', import.meta.url).pathname;
const WEB = join(REPO, 'apps/scanner/web');
const SITE = join(REPO, 'public/scanner');
const walk = d => (existsSync(d) ? readdirSync(d).flatMap(f => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : [p]; }) : []);
const rel = p => relative(REPO, p);
const read = p => readFileSync(p, 'utf8');
const stripComments = s => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
const SITE_JS = walk(join(SITE, 'js')).filter(p => /\.m?js$/.test(p));
const CSS_FILES = walk(join(SITE, 'css')).filter(p => p.endsWith('.css'));
const CSS = CSS_FILES.filter(p => !p.endsWith('tokens.css')).map(read).join('\n').replace(/\/\*[\s\S]*?\*\//g, '');
const base = f => f.split('/').pop();
const TEAM_VALUE = 'ui/team-value.js';

describe('no prices in the scanner UI', () => {
  it('no money, price or value copy in scanner code or pages', () => {
    const pages = walk(SITE).filter(p => p.endsWith('.html'));
    for (const f of [...SITE_JS, ...pages].filter(f => !f.endsWith(TEAM_VALUE))) expect(stripComments(read(f)), rel(f)).not.toMatch(/\$\$\{|['"`]\$\d|toFixed\(2\)|\bprices?\b|Est\. value|estimated_value|\bcurrency\b|\bUSD\b/i);
  });
  it('the one team-value file shows only what the server sent: no value of its own, nothing without the field', () => {
    const src = stripComments(read(join(SITE, 'js', TEAM_VALUE)));
    expect(src).not.toMatch(/['"`]\$\d|\bUSD\b|toFixed|\bprices?\b/i);
    // Money is a 2-decimal string with `currency` in the API (platform job P): shown only when both came from the server.
    expect(src).toMatch(/if \(!isMoney\(v\) \|\| typeof from\.currency !== 'string'\) return null;/);
    expect(src).toMatch(/const isMoney = v => typeof v === 'string' && \/\^-\?\\d\+\\\.\\d\{2\}\$\/\.test\(v\);/);
    expect(src).toMatch(/const m = card\?\.minifig;\n  if \(!m \|\| /);
    const users = SITE_JS.filter(f => !f.endsWith(TEAM_VALUE) && /team-value\.js/.test(read(f))).map(rel);
    expect(users.sort()).toEqual(['public/scanner/js/ui/card.js', 'public/scanner/js/ui/fig-pieces.js', 'public/scanner/js/ui/finish.js']);
  });
});

describe('T6/T7 nothing floats over controls', () => {
  it('position is only used inside .viewer', () => {
    const rules = [...CSS.matchAll(/([^{}]+)\{([^{}]*)\}/g)];
    const bad = rules.filter(([, sel, body]) => /position\s*:/.test(body) && !sel.trim().split(',').every(s => s.trim().startsWith('.viewer')));
    expect(bad.map(r => r[1].trim())).toEqual([]);
  });
  it('no toast, FAB, dialog, alert/confirm/prompt in scanner code', () => {
    for (const f of SITE_JS) expect(stripComments(read(f)), rel(f)).not.toMatch(/toast|\bfab\b|showModal|<dialog|['"]dialog['"]|\balert\(|\bconfirm\(|\bprompt\(/i);
    expect(CSS).not.toMatch(/\.toast|\.fab\b|dialog/);
  });
});

describe('T8 one home per action (ACTIONS.md)', () => {
  const md = read(join(WEB, 'ACTIONS.md'));
  const rows = [...md.matchAll(/^\| `([A-Za-z-]+)` \|[^|]*\|[^|]*\| (\d+[a-z]?(?:\.\d+)?) \|$/gm)].map(m => ({action: m[1], slice: m[2]}));
  const upTo = Number(/Shipped so far: \*\*slice (\d+)\*\*/.exec(md)[1]);
  const parts = [.../Shipped so far: [^\n]*/.exec(md)[0].matchAll(/\*\*(\d+[a-z](?:\.\d+)?)\*\*/g)].map(m => m[1]);
  const isShipped = s => (/^\d+$/.test(s) ? Number(s) <= upTo : parts.includes(s) || Number.parseInt(s, 10) <= upTo);
  const banned = [...md.split('## Banned')[1].split('\n\n')[0].matchAll(/`([a-z-]+)`/g)].map(m => m[1]);
  const code = SITE_JS.map(f => stripComments(read(f))).join('\n');
  const used = new Set([...code.matchAll(/'data-action': ?[`']([a-z-]+)[`']/g)].map(m => m[1]));
  const labels = /const LABELS = \{(.*)\};/.exec(read(join(SITE, 'js/ui/settings.js')))[1];
  for (const m of labels.matchAll(/(\w+): \{label:/g)) used.add(`setting-${m[1]}`);
  it('ACTIONS.md parses', () => { expect(rows.length).toBeGreaterThan(40); expect(banned).toContain('photo-fallback'); expect(banned).not.toContain('looks-good'); });
  it('every rendered action is listed', () => expect([...used].filter(a => !rows.some(r => r.action === a))).toEqual([]));
  it('every action for a shipped slice exists in code', () => expect(rows.filter(r => isShipped(r.slice) && !used.has(r.action)).map(r => r.action)).toEqual([]));
  it('no action from a later slice renders early', () => expect(rows.filter(r => !isShipped(r.slice) && used.has(r.action)).map(r => r.action)).toEqual([]));
  it('banned actions never appear', () => { for (const b of banned) expect(used.has(b), b).toBe(false); });
});

describe('T10 / T13 one store, one network module, one entry', () => {
  const hits = needle => SITE_JS.filter(f => stripComments(read(f)).includes(needle)).map(base);
  it('fetch only in api.js', () => expect(hits('fetch')).toEqual(['api.js']));
  it('indexedDB only in batch-log.js', () => expect(hits('indexedDB').filter(f => f !== 'batch-log.js')).toEqual([]));
  it('localStorage only for settings and theme', () => expect(hits('localStorage').filter(f => !['prefs.js', 'theme-boot.js'].includes(f))).toEqual([]));
  it('no sessionStorage, no cookies from script', () => { expect(hits('sessionStorage')).toEqual([]); expect(hits('document.cookie')).toEqual([]); });
  it('the browser never sends an Authorization header (sessions are the HttpOnly cookie)', () => expect(hits('authorization').concat(hits('Authorization'))).toEqual([]));
  it('no photo storage: nothing on the device writes image data', () => {
    for (const f of SITE_JS.filter(f => !f.endsWith('js/save-file.js'))) expect(stripComments(read(f)), rel(f)).not.toMatch(/caches\.open|toDataURL|createObjectURL|\/photos\b.*(blob|image)/i);
    expect(stripComments(read(join(SITE, 'js/save-file.js')))).not.toMatch(/caches\.open|toDataURL|indexedDB|localStorage|\/photos\b/i);
  });
  it('the one download helper saves only export files fetched from the server', () => {
    const users = SITE_JS.filter(f => !f.endsWith('js/save-file.js') && /save-file\.js/.test(read(f))).map(rel);
    expect(users).toEqual(['public/scanner/js/finish-flow.js']);
    const flow = stripComments(read(join(SITE, 'js/finish-flow.js')));
    expect(flow).toMatch(/const file = await downloadFile\(made\.data\.downloadUrl\);/);
    expect([...flow.matchAll(/\bsave\(/g)]).toHaveLength(1);
    expect(flow).toMatch(/save\(file\.blob, made\.data\.fileName\)/);
  });
  it('the browser never calls the recognizer or any outside API directly', () => {
    for (const f of SITE_JS) expect(stripComments(read(f)), rel(f)).not.toMatch(/fetch\(\s*['`"]https?:|new WebSocket|EventSource\(\s*['`"]https?:/);
    expect(SITE_JS.map(f => stripComments(read(f))).join('\n')).not.toMatch(/brickognize/i);
  });
  it('one main(): only main.js (and the finder worker, its own thread) runs code at import time', () => {
    for (const f of SITE_JS.filter(p => !/\/(main|theme-boot|finder-worker)\.js$/.test(p))) {
      const top = stripComments(read(f)).split('\n').filter(l => /^[a-zA-Z_$]/.test(l) && !/^(import|export|const|let|function|async function|class)\b/.test(l));
      expect(top, rel(f)).toEqual([]);
    }
  });
});

describe('T14 small files, one owner each', () => {
  const tracked = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', 'public/scanner', 'apps/scanner/web'], {cwd: REPO, encoding: 'utf8'}).split('\n').filter(Boolean);
  it('no source file over 300 lines', () => {
    expect(tracked.filter(f => /\.(m?js|css|html)$/.test(f)).filter(f => read(join(REPO, f)).split('\n').length > 300)).toEqual([]);
  });
  it('OWNERS.md covers every file', () => {
    const prefixes = [...read(join(WEB, 'OWNERS.md')).matchAll(/^\| `([^`]+)`/gm)].map(m => m[1]);
    expect(tracked.filter(f => !prefixes.some(p => f.startsWith(p)))).toEqual([]);
  });
});

describe('T15 tokens', () => {
  it('no raw colors outside tokens.css', () => expect(CSS).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i));
  it('no inline style colors from script', () => { for (const f of SITE_JS) expect(stripComments(read(f)), rel(f)).not.toMatch(/style\.(background|color)\b/); });
});

describe('copy rules', () => {
  const strings = [];
  for (const f of [...SITE_JS, ...walk(SITE).filter(p => p.endsWith('.html'))]) {
    for (const m of stripComments(read(f)).matchAll(/'((?:[^'\\\n]|\\.)*)'|`((?:[^`\\]|\\.)*)`|"((?:[^"\\\n]|\\.)*)"|>([^<>]+)</g)) {
      const t = m[1] ?? m[2] ?? m[3] ?? m[4];
      if (t && !/^https?:\/\//.test(t)) strings.push([rel(f), t]);
    }
  }
  it('no vendor or trademark names in any UI string', () => {
    expect(strings.filter(([, t]) => /brick\s?link|brickognize|brickstore|bricqer|lego|rebrickable|cloudflare/i.test(t))).toEqual([]);
  });
  it('no urgency copy', () => expect(strings.filter(([, t]) => /hurry|act fast|limited time|don't miss|last chance|only \d+ left|!!/i.test(t))).toEqual([]));
  it('errors never say "no parts found"', () => expect(strings.filter(([, t]) => /no parts found/i.test(t))).toEqual([]));
});

describe('LOCKED.md points at real tests', () => {
  it('every guard named in LOCKED.md exists', () => {
    const names = [...read(join(WEB, 'LOCKED.md')).matchAll(/`(\w[\w.-]*\.(?:test|spec)\.[jt]s) › ([^`]+)`/g)].map(m => [m[1], m[2]]);
    expect(names.length).toBeGreaterThan(20);
    const files = [...walk(join(WEB, 'tests')), ...walk(join(REPO, 'apps/scanner/tests'))];
    const missing = names.filter(([file, title]) => { const f = files.find(p => p.endsWith(`/${file}`)); return !f || !read(f).replace(/\\(['"])/g, '$1').includes(title); });
    expect(missing).toEqual([]);
  });
  it('every guard named in LOCKED.md really runs: a plain test()/it()/describe() title, no skip, only, or todo in its file', () => {
    const names = [...read(join(WEB, 'LOCKED.md')).matchAll(/`(\w[\w.-]*\.(?:test|spec)\.[jt]s) › ([^`]+)`/g)].map(m => [m[1], m[2]]);
    const files = [...walk(join(WEB, 'tests')), ...walk(join(REPO, 'apps/scanner/tests'))];
    const bad = [];
    for (const [file, title] of names) {
      const f = files.find(p => p.endsWith(`/${file}`)); if (!f) continue;
      const text = read(f).replace(/\\(['"])/g, '$1'); const at = text.indexOf(title); if (at < 0) continue;
      if (!/\b(?:test|it|describe)\(\s*(?:['"]|`[^`]*)$/.test(text.slice(Math.max(0, at - 80), at))) bad.push(`${file} › ${title}: not a plain test()/it()/describe() title`);
      if (/\b(?:describe|test|it)\.(?:skip|only|todo|skipIf|runIf|fixme)\b|\bx(?:it|test|describe)\(/.test(text)) bad.push(`${file}: has skip, only, or todo`);
    }
    expect([...new Set(bad)]).toEqual([]);
  });
});

describe('API choices stay out of DOM names (platform job P)', () => {
  it('UPPER_CASE API choices never leak into DOM event names, data-action values or class names', () => {
    const bad = [];
    for (const file of walk(join(SITE, 'js')).filter(f => f.endsWith('.js'))) {
      const text = read(file);
      for (const m of text.matchAll(/addEventListener\('([^']+)'/g)) if (m[1] !== m[1].toLowerCase()) bad.push(`${rel(file)}: event '${m[1]}'`);
      for (const m of text.matchAll(/'data-action': '([^']+)'/g)) if (/[A-Z]/.test(m[1])) bad.push(`${rel(file)}: data-action '${m[1]}'`);
      for (const m of text.matchAll(/\bclass: '([^']+)'/g)) if (/\b[A-Z][A-Z_]+\b/.test(m[1])) bad.push(`${rel(file)}: class '${m[1]}'`);
    }
    expect(bad).toEqual([]);
  });
});
