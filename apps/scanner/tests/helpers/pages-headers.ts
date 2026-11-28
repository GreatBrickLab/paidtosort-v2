// TEST ONLY. Applies public/_headers to static replies on the local test server, so every local screen test runs under
// the same CSP and camera policy as Pages. Supports what the file uses: `/*`-style splats and `! Name` to detach.
// The real Pages behavior is checked separately against `wrangler pages dev` (web/tests/e2e/shipped.spec.js).
import { readFileSync } from 'node:fs';

type Rule = { re: RegExp; detach: string[]; set: [string, string][] };

export function parseHeaders(text: string): Rule[] {
  const rules: Rule[] = [];
  for (const line of text.split('\n')) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    if (!/^\s/.test(line)) { rules.push({ re: new RegExp(`^${line.trim().replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`), detach: [], set: [] }); continue; }
    const rule = rules[rules.length - 1]; const t = line.trim();
    if (t.startsWith('!')) rule.detach.push(t.slice(1).trim().toLowerCase());
    else { const i = t.indexOf(':'); rule.set.push([t.slice(0, i).trim().toLowerCase(), t.slice(i + 1).trim()]); }
  }
  return rules;
}

export function headersFor(rules: Rule[], path: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const r of rules.filter((x) => x.re.test(path))) {
    for (const d of r.detach) delete out[d];
    for (const [k, v] of r.set) out[k] = out[k] ? `${out[k]}, ${v}` : v;
  }
  return out;
}

export const loadHeaders = (file: string) => parseHeaders(readFileSync(file, 'utf8'));
