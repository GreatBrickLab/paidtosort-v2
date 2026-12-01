// Batch names and drawer codes. Ideas from part-scanner-v2-wip/site/scanner-v2/js/shared/names.js (reviewed Nov 24 2026).
// Chris Nov 23 R1: auto names like "Sam 11-24-26", then " B", " C" the same day (America/Chicago date).
// Drawer codes are stored exactly as typed (first spelling per batch) and match case-folded by their key (drawerKey, API-RULES §9.9;
// P&O data rule, DECISIONS conflict #7). Screens show the first typed spelling; the key is for matching only.

export function dayStamp(at: Date | string, timeZone = 'America/Chicago'): string {
  const d = at instanceof Date ? at : new Date(at);
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, year: '2-digit', month: '2-digit', day: '2-digit' })
    .formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.month}-${p.day}-${p.year}`;
}

export function firstName(name: string): string {
  return String(name || 'Sorter').trim().split(/\s+/)[0] || 'Sorter';
}

export function nextBatchName(name: string, at: Date | string, existing: string[]): string {
  const base = `${firstName(name)} ${dayStamp(at)}`;
  const taken = new Set(existing);
  if (!taken.has(base)) return base;
  for (let i = 1; i < 26; i++) {
    const n = `${base} ${String.fromCharCode(65 + i)}`;
    if (!taken.has(n)) return n;
  }
  return `${base} ${existing.length + 1}`;
}

const DRAWER_RE = /^[A-Z0-9][A-Z0-9 ._-]{0,23}$/;
/** Today's (legacy) key: 24 characters of A-Z 0-9 space . _ -, or null. Kept for stored events without the `drawer_key` marker. */
export function normDrawer(raw: unknown): string | null {
  const code = String(raw ?? '').trim().replace(/\s+/g, ' ').toUpperCase();
  return DRAWER_RE.test(code) ? code : null;
}

// Drawer-code widening (BRIEF-drawer-code-widening-20261130, API-RULES §9.9): store location codes up to 128 code points.
/** The payload marker on drawer events written after the widening: only those use `drawerKey`. The server sets it. */
export const DRAWER_KEY_VERSION = 'a1';
export const DRAWER_CODE_MAX = 128;
export type DrawerCodeProblem = 'drawer_code_too_long' | 'drawer_code_invalid_character' | 'drawer_code_blank';
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
/**
 * Control characters, and the characters that reorder, hide or fake text: bidi marks and overrides, zero-width marks and joiners,
 * line and paragraph separators, the byte order mark, the soft hyphen, Hangul fillers, the Mongolian vowel separator, interlinear
 * annotation and object replacement marks, variation selectors and Unicode tag characters. One list, used by the recognizer's
 * cleanName and by drawerCodeProblem (A&S PR52 M1). A `u`-flag character class.
 */
export const UNSAFE_CHAR_CLASS = '[\\u0000-\\u001f\\u007f-\\u009f\\u00ad\\u061c\\u115f\\u1160\\u180e\\u200b-\\u200f\\u2028-\\u202e\\u2060-\\u206f\\u3164\\ufe00-\\ufe0f\\ufeff\\uffa0\\ufff9-\\ufffc\\u{e0000}-\\u{e007f}\\u{e0100}-\\u{e01ef}]';
const UNSAFE = new RegExp(UNSAFE_CHAR_CLASS, 'u');
/** Noncharacters (U+FDD0-FDEF and every U+xFFFE/xFFFF, U+FFFE and U+FFFF included) and lone surrogates: never in a stored code. */
const NONCHAR = /\p{Noncharacter_Code_Point}/u;
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

/**
 * Why a drawer code as sent can't be stored, or null when it can. 1-128 code points (an astral character counts once), at least one
 * non-space character, no control character except LF, and CR only right before LF, and none of UNSAFE_CHAR_CLASS, noncharacters or
 * lone surrogates (so a code made only of invisible characters is refused too). The code is then stored exactly as sent.
 */
export function drawerCodeProblem(raw: unknown): DrawerCodeProblem | null {
  if (typeof raw !== 'string' || !/\S/.test(raw)) return 'drawer_code_blank';
  const rest = raw.replace(/\r\n|\n/g, '');
  if (CONTROL.test(rest) || UNSAFE.test(rest) || NONCHAR.test(rest) || LONE_SURROGATE.test(rest)) return 'drawer_code_invalid_character';
  if ([...raw].length > DRAWER_CODE_MAX) return 'drawer_code_too_long';
  return null;
}

/**
 * The matching key for a drawer code (Key A). A code valid today keeps exactly today's key (legacy branch, LOCK
 * drawer-key-legacy-equal). Any other code: trimmed, each whitespace run (LF and CRLF too) becomes one space, and only ASCII
 * a-z is upper-cased. Never truncated or hashed. null for a code that can't be stored (see drawerCodeProblem).
 */
export function drawerKey(raw: unknown): string | null {
  const legacy = normDrawer(raw);
  if (legacy) return legacy;
  if (drawerCodeProblem(raw)) return null;
  return (raw as string).trim().replace(/\s+/g, ' ').replace(/[a-z]/g, (ch) => ch.toUpperCase());
}

/** The key for a stored drawer event: `drawerKey` when it carries the marker, else today's rule (old batches replay unchanged). */
export const eventDrawerKey = (raw: unknown, marked: boolean) => (marked ? drawerKey(raw) : normDrawer(raw));

/** scan-<batch-slug>-YYYYMMDD-HHMM.<ext> in America/Chicago. */
export function exportFileName(batchName: string, at: Date | string, ext: string): string {
  const d = at instanceof Date ? at : new Date(at);
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(d).map((x) => [x.type, x.value]));
  const slug = String(batchName || 'batch').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'batch';
  return `scan-${slug}-${p.year}${p.month}${p.day}-${p.hour}${p.minute}.${ext}`;
}
