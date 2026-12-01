// QA 7dec9a6f N3: every badge id the screen can show has its own chip style (no fallback to the plain navy chip).
import {describe, it, expect} from 'vitest';
import {readFileSync} from 'node:fs';

const css = readFileSync(new URL('../../../../../public/scanner/css/scanner.css', import.meta.url), 'utf8');
const card = readFileSync(new URL('../../../../../public/scanner/js/ui/card.js', import.meta.url), 'utf8');
const ids = [...card.match(/const BADGE = \{([^}]*)\}/)[1].matchAll(/(\w+):/g)].map(m => m[1].toLowerCase()); // ids are UPPER in the API (P); classes stay lower case

describe('badge chip styles', () => {
  it('reads the badge ids from the card', () => { expect(ids).toEqual(expect.arrayContaining(['wanted', 'held_fig', 'rare_1', 'rare_5', 'rare_20'])); });
  it.each(ids)('%s has a .badge-<id> rule using tokens only', id => {
    const rule = css.match(new RegExp(`[^}]*\\.badge-${id}(?![\\w-])[^{]*\\{([^}]*)\\}`));
    expect(rule, id).not.toBeNull();
    expect(rule[1]).toMatch(/background:var\(--[\w-]+\)/); expect(rule[1]).not.toMatch(/#[0-9a-f]{3,6}/i);
  });
});
