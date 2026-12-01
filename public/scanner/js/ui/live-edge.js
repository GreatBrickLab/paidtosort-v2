// The live edge: the bottom of the batch list, always holding the single next thing to do (PLATFORM-SPEC FL-2),
// plus the sync line (v1 failure #11) and a row for each change the server refused. In flow, never floating.
import {h} from './dom.js';
import {syncText} from '../batch-log.js';
import {SIGN_IN_URL} from './gate.js';
import {drawerLabel} from '../shared/reducer.js';

// The server's rejection reasons are UPPER_CASE codes (0.2.0-draft1); a row refused before that kept its lower-case one.
const REFUSED = {BATCH_FINISHED: 'this batch is finished', BATCH_PROCESSED: 'this batch is processed', BAD_DRAWER_CODE: 'that location code is too long or has a character that can\'t be used', NO_DRAWER_OPEN: 'no drawer was open'};
const refusedText = r => { const code = String(r ?? '').toUpperCase(); return REFUSED[code] ?? code.toLowerCase().replace(/_/g, ' '); };
const what = ev => (ev?.type === 'drawer.opened' ? `Drawer ${String(ev.payload.code).trim().replace(/\s+/g, ' ')}` : ev?.type === 'photo.taken' ? 'A photo' : 'A change');

/** One sentence: what to do next. ro = null when you can add to this batch, else why you can't. */
export function nextText(state, ro) {
  if (ro) return ro;
  if (!state.current_drawer) return 'Scan or type the label of the first drawer.';
  return `Drawer ${drawerLabel(state, state.current_drawer)} is open. Take a photo of its parts, or scan the next label to start a new drawer.`;
}

export function syncLine(status) {
  const t = syncText(status);
  return h('div', {class: `sync-line tone-${t.tone}`},
    h('p', {role: 'status', 'data-slot': 'sync'}, t.text),
    t.retry ? h('button', {type: 'button', class: 'btn btn-line', 'data-action': 'retry-sync'}, 'Try now') : null,
    t.signIn ? h('a', {class: 'btn btn-line', href: SIGN_IN_URL, 'data-action': 'sign-in'}, 'Sign in again') : null);
}

export function refusedRows(rejected) {
  if (!rejected.length) return null;
  return h('div', {class: 'row-note tone-bad', 'data-slot': 'refused'},
    h('ul', {class: 'plain'}, rejected.map(x => h('li', {}, `${what(x.event)} wasn't saved: ${refusedText(x.reason)}.`))),
    h('div', {class: 'row-inline'}, h('button', {type: 'button', class: 'btn btn-line', 'data-action': 'dismiss-rejected'}, 'OK')));
}

/** The drawer field. Built once and kept, so polling never wipes what someone is typing or scanning. */
export function drawerForm() {
  return h('form', {class: 'field drawer-form', 'data-slot': 'drawer-form', novalidate: true},
    h('label', {class: 'label', for: 'drawer-code'}, 'Drawer label'),
    h('p', {class: 'muted', id: 'drawer-help'}, 'Scan it with a barcode reader, or type it.'),
    h('div', {class: 'row-inline'},
      h('input', {class: 'input mono', id: 'drawer-code', name: 'code', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false',
        enterkeyhint: 'go', 'aria-describedby': 'drawer-help'}),
      h('button', {type: 'submit', class: 'btn btn-gold', 'data-action': 'open-drawer'}, 'Open drawer')),
    h('p', {class: 'field-error', id: 'drawer-err', role: 'alert', hidden: true}));
}
