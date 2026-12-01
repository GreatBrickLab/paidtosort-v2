// SI: A&S's preview-only test sign-in (HANDOFF 0005). Works only on preview hosts set up by A&S; everywhere else the
// server answers 404, and this page checks the host first (preview-host.js, the server's rule): off preview it shows only
// that staff sign-in is not available, with no key field, no form and no request to the sign-in endpoint. Not linked from any other page. The key lives only in the password field
// until it is sent, then the field is cleared; it is never stored or put in the URL.
import {h, clear, put} from '../ui/dom.js';
import {getMe, previewSignIn, signOut, reason} from '../api.js';
import {applyTheme} from '../prefs.js';
import {isPreviewHost} from '../preview-host.js';

export const NOT_HERE = "Staff sign-in isn't available here yet";

// Told apart by status only (C10). A&S's sign-in route keeps its own 401 for a wrong key; the scanner API never answers 401
// (P C2): a signed-out GET /me/ is a 403, which this page reads as "not signed in yet".
export function signInError(r) {
  if (r.status === 401) return 'That test key is not valid.';
  if (r.status === 404) return 'Test sign-in is not available here.';
  if (r.status === 429) return `Too many tries. Wait ${r.retryAfterS ?? 60} seconds, then try again.`;
  return `Couldn't sign in: ${reason(r)}`;
}

export async function main(root = document.querySelector('[data-slot="page"]'), {go = url => location.assign(url), host = location.hostname} = {}) {
  applyTheme();
  // The host check comes before any request: off preview there is no /me/ and no auth call at all; on preview the first
  // request (/me/) goes out only after it. data-host-check records the result so the e2e test can check that order (A&S).
  document.body.dataset.hostCheck = isPreviewHost(host) ? 'preview' : 'off';
  if (!isPreviewHost(host)) {
    put(clear(root), [h('h1', {tabindex: '-1'}, NOT_HERE)]);
    document.body.dataset.ready = 'true';
    return;
  }
  const ui = {me: null, busy: false, error: null, note: null, focus: null};

  function render() {
    const page = [h('h1', {tabindex: '-1'}, 'Preview test sign-in'),
      h('p', {class: 'muted'}, 'For testing the preview only. Use the test key you were given.')];
    if (ui.me) {
      page.push(h('section', {class: 'panel', 'aria-labelledby': 'in-h'}, h('h2', {id: 'in-h'}, `Signed in as ${ui.me.name}`),
        h('div', {class: 'row-inline'},
          h('a', {class: 'btn btn-gold', href: '/scanner/', 'data-action': 'back-to-batches'}, 'Your batches'),
          h('button', {type: 'button', class: 'btn btn-line', 'data-action': 'sign-out', disabled: ui.busy}, ui.busy ? 'Signing out…' : 'Sign out'))));
    } else {
      page.push(h('form', {class: 'panel', method: 'post', 'aria-labelledby': 'key-h', novalidate: true},
        h('h2', {id: 'key-h'}, 'Sign in with a test key'),
        h('div', {class: 'field'}, h('label', {class: 'label', for: 'test-key'}, 'Test key'),
          h('input', {id: 'test-key', class: 'input', type: 'password', name: 'key', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false',
            required: true, 'aria-describedby': ui.error ? 'key-error' : null, 'aria-invalid': ui.error ? 'true' : null})),
        ui.error ? h('p', {class: 'row-note tone-bad', id: 'key-error', role: 'alert'}, ui.error) : null,
        ui.note ? h('p', {class: 'row-note tone-ok', role: 'status'}, ui.note) : null,
        h('div', {class: 'row-inline'}, h('button', {type: 'submit', class: 'btn btn-gold', 'data-action': 'preview-sign-in', disabled: ui.busy}, ui.busy ? 'Signing in…' : 'Sign in'))));
    }
    put(clear(root), page);
    document.querySelector('[data-slot="who"]').textContent = ui.me?.name ?? '';
    if (ui.focus) { root.querySelector(ui.focus)?.focus(); ui.focus = null; }
    document.body.dataset.ready = 'true';
  }

  async function submit(form) {
    const field = form.elements.key; const key = field.value.trim();
    field.value = '';
    if (!key) { ui.error = 'Enter your test key.'; ui.focus = '#test-key'; return render(); }
    ui.busy = true; ui.error = null; ui.note = null; render();
    const r = await previewSignIn(key);
    ui.busy = false;
    if (!r.ok) { ui.error = signInError(r); ui.focus = '#test-key'; return render(); }
    const me = await getMe();
    if (me.ok) return go('/scanner/');
    ui.error = `Signed in, but the scanner didn't accept the session: ${reason(me)}`;
    return render();
  }
  async function out() {
    ui.busy = true; render();
    const r = await signOut();
    ui.busy = false;
    if (r.ok || r.status === 404) { ui.me = null; ui.note = 'Signed out. Changes not yet sent stay on this device for you.'; ui.focus = 'h1'; }
    else ui.error = `Couldn't sign out: ${reason(r)}`;
    render();
  }

  root.addEventListener('submit', e => { e.preventDefault(); submit(e.target); });
  root.addEventListener('click', e => { if (e.target.closest('[data-action="sign-out"]')) out(); });

  const me = await getMe();
  if (me.ok) ui.me = me.data.user;
  render();
}
