// The batch as the screens see it: reduce(server events, then this device's outbox). Same rules as the server's
// src/scanner/reducer.ts for every event type the screens show so far; web/tests/unit/reducer-parity.test.js runs both
// on the same events and fails if they disagree. Cards join in slice 4.
export const DRAWER_RE = /^[A-Z0-9][A-Z0-9 ._-]{0,23}$/;

/** Today's (legacy) key: drawer codes are UPPER case (`3d` is `3D`). null when the label doesn't fit the old 24-character rule. */
export function normDrawer(raw) {
  const code = String(raw ?? '').trim().replace(/\s+/g, ' ').toUpperCase();
  return DRAWER_RE.test(code) ? code : null;
}

// Drawer-code widening (API-RULES §9.9): the same rules as the server's names.ts (drawerCodeProblem, drawerKey, the event marker).
export const DRAWER_KEY_VERSION = 'a1';
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
/** The same list as the server's UNSAFE_CHAR_CLASS (names.ts): characters that reorder, hide or fake text (A&S PR52 M1). */
export const UNSAFE_CHAR_CLASS = '[\\u0000-\\u001f\\u007f-\\u009f\\u00ad\\u061c\\u115f\\u1160\\u180e\\u200b-\\u200f\\u2028-\\u202e\\u2060-\\u206f\\u3164\\ufe00-\\ufe0f\\ufeff\\uffa0\\ufff9-\\ufffc\\u{e0000}-\\u{e007f}\\u{e0100}-\\u{e01ef}]';
const UNSAFE = new RegExp(UNSAFE_CHAR_CLASS, 'u');
const NONCHAR = /\p{Noncharacter_Code_Point}/u;
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
/** Why a drawer code can't be stored ('drawer_code_too_long' | 'drawer_code_invalid_character' | 'drawer_code_blank'), or null.
 * Refuses controls (LF and CRLF aside), UNSAFE_CHAR_CLASS, noncharacters and lone surrogates, like the server. */
export function drawerCodeProblem(raw) {
  if (typeof raw !== 'string' || !/\S/.test(raw)) return 'drawer_code_blank';
  const rest = raw.replace(/\r\n|\n/g, '');
  if (CONTROL.test(rest) || UNSAFE.test(rest) || NONCHAR.test(rest) || LONE_SURROGATE.test(rest)) return 'drawer_code_invalid_character';
  if ([...raw].length > 128) return 'drawer_code_too_long';
  return null;
}
/** The matching key (Key A): a code valid today keeps today's key; else trimmed, whitespace runs to one space, ASCII a-z upper-cased. */
export function drawerKey(raw) {
  const legacy = normDrawer(raw);
  if (legacy) return legacy;
  if (drawerCodeProblem(raw)) return null;
  return raw.trim().replace(/\s+/g, ' ').replace(/[a-z]/g, ch => ch.toUpperCase());
}
/** Stored events use drawerKey only with the server's marker; this device's unsent events (no seq yet) are new, so they use it too. */
const marked = e => e.payload?.drawer_key === DRAWER_KEY_VERSION || e.seq === undefined;
const keyOf = (e, raw) => (marked(e) ? drawerKey(raw) : normDrawer(raw));
/** How a drawer is shown: its first typed spelling, trimmed with spaces collapsed; the key when there is none. */
export const drawerLabel = (state, code) => { const d = state.drawers.find(x => x.code === code); return String(d?.entered ?? code ?? '').trim().replace(/\s+/g, ' ') || String(code ?? ''); };

export function reduce(events) {
  const s = {name: '', condition: 'U', status: 'open', owner_id: '', created_at: '', drawers: [], current_drawer: null, photos: 0, photo_list: [], last_seq: 0};
  for (const e of events) {
    const p = e.payload || {};
    if (e.seq > s.last_seq) s.last_seq = e.seq;
    switch (e.type) {
      case 'batch.created': Object.assign(s, {name: String(p.name || ''), condition: p.condition === 'N' ? 'N' : 'U', owner_id: e.user_id ?? '', created_at: e.at}); break;
      case 'batch.renamed': if (p.name) s.name = String(p.name).slice(0, 60); break;
      case 'drawer.opened': {
        const code = keyOf(e, p.code); if (!code) break;
        // entered: the first spelling typed in this batch, shown in headings (the key is for matching only); same rule as the server.
        if (!s.drawers.some(d => d.code === code)) s.drawers.push({code, entered: marked(e) ? String(p.code) : code, order: s.drawers.length, photos: 0});
        s.current_drawer = code; break;
      }
      case 'photo.taken': {
        const drawer = keyOf(e, p.drawer_code) ?? s.current_drawer; if (!drawer || !p.photo_id) break;
        s.photos++; const d = s.drawers.find(x => x.code === drawer); if (d) d.photos++;
        s.photo_list.push({id: String(p.photo_id), number: s.photos, drawer, boxes: p.boxes | 0}); break;
      }
      case 'batch.finished': s.status = 'finished'; break;
      case 'batch.reopened': if (s.status === 'finished') s.status = 'open'; break;
      case 'batch.processed': s.status = 'processed'; break;
      default: break;
    }
  }
  return s;
}
