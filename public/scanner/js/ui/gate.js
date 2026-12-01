// The rows shown instead of a screen when the scanner can't be used: signed out, no scanner role yet, no store yet, server
// unreachable, not found. Never a blank page and never an empty list (L-26). The gate comes from GET /me/ (role, storeKnown),
// never from `need` in a 403 body (A&S API-O5-O6 C1). Pending and no-store gates have Sign out, so they are not dead ends.
import {h} from './dom.js';
import {getMe, isSignedOut, signOut, reason} from '../api.js';

export {isSignedOut};

// Where signing out, and every Sign in again, lands: the scanner's sign-in page (QA eb24eee9: the platform root shows the
// health JSON). A&S owns sign-in; when their own sign-in page has a fixed address, this points there instead.
export const SIGN_IN_URL = '/scanner/sign-in';

/** Returns {gate: 'ok', me}, {gate: 'pending' | 'nostore', me} or {gate: 'out' | 'error', why}. A refused /me/ (403, C2) is signed out. */
export async function whoAmI() {
  const r = await getMe();
  if (r.ok) {
    document.querySelector('[data-slot="who"]').textContent = r.data.user.name; signOutButton();
    const gate = r.data.user.role === 'PENDING' ? 'pending' : r.data.storeKnown === false ? 'nostore' : 'ok';
    return {gate, me: r.data};
  }
  return {gate: r.status === 401 || r.status === 403 ? 'out' : 'error', why: reason(r)};
}

/** Signs out from any button; unsent changes stay on this device for their owner (L-32). `say` shows a failure. */
async function signOutFrom(b, say) {
  b.disabled = true; b.textContent = 'Signing out…';
  const r = await signOut();
  if (r.ok || r.status === 401) { location.assign(SIGN_IN_URL); return; }
  b.disabled = false; b.textContent = 'Sign out';
  say(`Couldn't sign out: ${reason(r)}`);
}

/** Sign out in the top bar of every signed-in scanner screen (QA 03fdd52f). Unsent changes stay on this device for their owner (L-32). */
function signOutButton() {
  const bar = document.querySelector('.topbar');
  if (!bar || bar.querySelector('[data-action="sign-out"]')) return;
  const who = bar.querySelector('[data-slot="who"]');
  // A live region before any change, so "Couldn't sign out" is announced (API Manager review of #50, N1).
  who?.setAttribute('role', 'status');
  const b = h('button', {type: 'button', class: 'btn btn-line btn-out', 'data-action': 'sign-out'}, 'Sign out');
  b.addEventListener('click', () => signOutFrom(b, text => { if (who) who.textContent = text; }));
  bar.append(b);
}

/** Sign out inside a gate (QA 7dec9a6f F2): no retry there, since only an admin can fix it. */
function signOutRow() {
  const note = h('p', {class: 'muted', role: 'status', 'data-slot': 'gate-note'});
  const b = h('button', {type: 'button', class: 'btn btn-gold btn-gate', 'data-action': 'gate-sign-out'}, 'Sign out');
  b.addEventListener('click', () => signOutFrom(b, text => { note.textContent = text; }));
  return [h('div', {class: 'row-inline'}, b), note];
}

const panel = (title, ...kids) => h('section', {class: 'panel', 'aria-labelledby': 'gate-h'}, h('h2', {id: 'gate-h'}, title), kids);

export function gatePanel(gate, why) {
  if (gate === 'out') return panel('You are signed out', h('p', {}, 'Your batches are saved on the server. Sign in again to see them.'),
    h('div', {class: 'row-inline'}, h('a', {class: 'btn btn-gold', href: SIGN_IN_URL, 'data-action': 'sign-in'}, 'Sign in again')));
  if (gate === 'pending') return panel('This account can\'t use the scanner yet', h('p', {}, 'Your account has no scanner role yet. Ask an admin to give it scanner access, then sign in again.'), signOutRow());
  if (gate === 'nostore') return panel('This account isn\'t linked to a store yet', h('p', {}, 'Ask an admin to link your account to your store, then sign in again.'), signOutRow());
  if (gate === 'missing') return panel('We couldn\'t find that batch', h('p', {}, 'It may belong to another sorter, or the link is wrong.'),
    h('div', {class: 'row-inline'}, h('a', {class: 'btn btn-line', href: '/scanner/', 'data-action': 'back-to-batches'}, 'Back to your batches')));
  return panel('Couldn\'t reach the scanner', h('p', {'data-slot': 'reason'}, why),
    h('div', {class: 'row-inline'}, h('button', {type: 'button', class: 'btn btn-line', 'data-action': 'reload-list'}, 'Try again')));
}
