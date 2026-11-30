// A&S PR #52 review M1: their proposed lock, added as written (plus a check that both sides use the one list). A location code is stored forever "as sent" and written into BSX/CSV/JSON
// import files and onto labels, so it must never carry characters that reorder, hide or fake text, and a code made only of
// invisible characters is blank. Same set as the recognizer's UNSAFE_CHARS (adapters/recognizer.ts). Fails at 9afbf4ea.
// LOCK drawer-code-no-invisible: bidi controls, zero-width/format characters, fillers, noncharacters, lone surrogates and tag
// characters are drawer_code_invalid_character; a code with no visible character is drawer_code_blank. Browser and server agree.
import { describe, expect, test } from 'vitest';
import { UNSAFE_CHAR_CLASS, drawerCodeProblem } from '../src/scanner/names';
// @ts-expect-error plain JS module shared with the browser
import * as web from '../../../public/scanner/js/shared/reducer.js';

const INVALID = ['A\u202eB', 'A\u202aB', 'A\u2066B', 'A\u2069B', 'A\u200eB', 'A\u061cB', 'A\u200bB', 'A\u200dB', 'A\u2060B', 'A\ufeffB', 'A\u00adB',
  'A\u2028B', 'A\u2029B', 'A\u180eB', 'A\ufe0fB', 'A\ufffeB', 'A\uffffB', 'A\ud800B', 'A\udc00B', 'A\u{e0041}B', 'A\ufff9B'];
const BLANK = ['\u200b', '\u3164', '\u115f\u1160', '\u{e0020}', ' \u200b ', '\ufeff'];
const OK = ['A1', 'Shelf 3 / Row (A)', 'A\nB', 'A\r\nB', 'Étagère 2', '棚 3', '😀 bin', 'A\u00a0B'];

describe('drawer codes carry no invisible or reordering characters', () => {
  test('LOCK drawer-code-no-invisible: invisible or reordering characters are refused, invisible-only is blank, browser = server', () => {
    for (const v of INVALID) {
      expect(drawerCodeProblem(v), JSON.stringify(v)).toBe('drawer_code_invalid_character');
      expect(web.drawerCodeProblem(v), `web ${JSON.stringify(v)}`).toBe('drawer_code_invalid_character');
    }
    for (const v of BLANK) {
      expect(drawerCodeProblem(v), JSON.stringify(v)).toMatch(/^drawer_code_(blank|invalid_character)$/);
      expect(web.drawerCodeProblem(v), `web ${JSON.stringify(v)}`).toMatch(/^drawer_code_(blank|invalid_character)$/);
    }
    for (const v of OK) { expect(drawerCodeProblem(v), JSON.stringify(v)).toBeNull(); expect(web.drawerCodeProblem(v)).toBeNull(); }
  });
  test('the browser rule uses the same character list as the server (names.ts UNSAFE_CHAR_CLASS, shared with the recognizer)', () => {
    expect(web.UNSAFE_CHAR_CLASS).toBe(UNSAFE_CHAR_CLASS);
  });
});
