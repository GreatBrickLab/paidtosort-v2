// The rows shown instead of a screen when the scanner can't be used: signed out, no access, server unreachable, not found.
// Never a blank page and never an empty list (L-26).
import {h} from './dom.js';
import {getMe, signOut, reason} from '../api.js';

// A&S owns sign-in; this is the platform home until their sign-in page has a fixed address.
export const SIGN_IN_URL = '/';

/** Returns {gate: 'ok', me} or {gate: 'out' | 'denied' | 'error', why}. */
export async function whoAmI() {
  const r = await getMe();
  if (r.ok) { document.querySelector('[data-slot="who"]').textContent = r.data.user.name; signOutButton(); return {gate: 'ok', me: r.data}; }
  return {gate: r.status === 401 ? 'out' : r.status === 403 && r.problem.need === 'role' ? 'denied' : 'error', why: reason(r)};
}

/** Sign out in the top bar of every signed-in scanner screen (QA 03fdd52f). Unsent changes stay on this device for their owner (L-32). */
function signOutButton() {
  const bar = document.querySelector('.topbar');
  if (!bar || bar.querySelector('[data-action="sign-out"]')) return;
  const who = bar.querySelector('[data-slot="who"]');
  // A live region before any change, so "Couldn't sign out" is announced (API Manager review of #50, N1).
  who?.setAttribute('role', 'status');
  const b = h('button', {type: 'button', class: 'btn btn-line btn-out', 'data-action': 'sign-out'}, 'Sign out');
  b.addEventListener('click', async () => {
    b.disabled = true; b.textContent = 'Signing out…';
    const r = await signOut();
    if (r.ok || r.status === 401) { location.assign(SIGN_IN_URL); return; }
    b.disabled = false; b.textContent = 'Sign out';
    if (who) who.textContent = `Couldn't sign out: ${reason(r)}`;
  });
  bar.append(b);
}

const panel = (title, ...kids) => h('section', {class: 'panel', 'aria-labelledby': 'gate-h'}, h('h2', {id: 'gate-h'}, title), kids);

export function gatePanel(gate, why) {
  if (gate === 'out') return panel('You are signed out', h('p', {}, 'Your batches are saved on the server. Sign in again to see them.'),
    h('div', {class: 'row-inline'}, h('a', {class: 'btn btn-gold', href: SIGN_IN_URL, 'data-action': 'sign-in'}, 'Sign in again')));
  if (gate === 'denied') return panel('This account can\'t use the scanner yet', h('p', {}, 'Ask an admin to give your account scanner access.'));
  if (gate === 'missing') return panel('We couldn\'t find that batch', h('p', {}, 'It may belong to another sorter, or the link is wrong.'),
    h('div', {class: 'row-inline'}, h('a', {class: 'btn btn-line', href: '/scanner/', 'data-action': 'back-to-batches'}, 'Back to your batches')));
  return panel('Couldn\'t reach the scanner', h('p', {'data-slot': 'reason'}, why),
    h('div', {class: 'row-inline'}, h('button', {type: 'button', class: 'btn btn-line', 'data-action': 'reload-list'}, 'Try again')));
}
