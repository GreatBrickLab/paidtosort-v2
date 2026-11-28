// S1: the batch list, first screen of the scanner (Chris, Nov 23 9:08 AM). Open batch on top; one open batch per sorter.
// Everything shown comes from the scanner API; this page keeps no store of its own.
import {h, clear, put} from '../ui/dom.js';
import {getMe, listBatches, createBatch, renameBatch, newKey, reason} from '../api.js';
import {batchRow} from '../ui/batch-row.js';
import {settingsPanel} from '../ui/settings.js';
import {applyTheme, savePref} from '../prefs.js';

// A&S owns sign-in; this is the platform home until their sign-in page has a fixed address.
const SIGN_IN_URL = '/';

export async function main(root = document.querySelector('[data-slot="page"]')) {
  applyTheme();
  const ui = {gate: 'loading', me: null, open: null, rows: [], cursor: null, all: false, condition: 'U', status: null, loadError: null,
    renaming: null, renameError: null, startKey: null, busy: false, focus: null};
  const scopes = () => ui.me?.key.scopes ?? [];

  async function signIn() {
    const r = await getMe();
    if (r.ok) { ui.me = r.data; ui.gate = 'ok'; document.querySelector('[data-slot="who"]').textContent = r.data.user.name; return true; }
    ui.gate = r.status === 401 ? 'out' : r.status === 403 && r.problem.need === 'role' ? 'denied' : 'error';
    ui.loadError = reason(r);
    return false;
  }
  async function load({more = false} = {}) {
    const owner = ui.all ? 'all' : 'me';
    const [open, list] = await Promise.all([
      more ? {ok: true, data: {data: ui.open ? [ui.open] : []}} : listBatches({owner: 'me', status: 'open', limit: 1}),
      listBatches({owner, cursor: more ? ui.cursor : undefined})]);
    const bad = [open, list].find(r => !r.ok);
    if (bad?.status === 401) { ui.gate = 'out'; return; }
    if (bad) { ui.loadError = reason(bad); return; }
    ui.loadError = null;
    ui.open = open.data.data[0] ?? null;
    const fresh = list.data.data.filter(b => b.id !== ui.open?.id);
    ui.rows = more ? [...ui.rows, ...fresh] : fresh;
    ui.cursor = list.data.has_more ? list.data.next_cursor : null;
  }

  function gatePanel() {
    if (ui.gate === 'out') return h('section', {class: 'panel', 'aria-labelledby': 'gate-h'}, h('h2', {id: 'gate-h'}, 'You are signed out'),
      h('p', {}, 'Your batches are saved on the server. Sign in again to see them.'),
      h('div', {class: 'row-inline'}, h('a', {class: 'btn btn-gold', href: SIGN_IN_URL, 'data-action': 'sign-in'}, 'Sign in again')));
    if (ui.gate === 'denied') return h('section', {class: 'panel', 'aria-labelledby': 'gate-h'}, h('h2', {id: 'gate-h'}, 'This account can\'t use the scanner yet'),
      h('p', {}, 'Ask an admin to give your account scanner access.'));
    return h('section', {class: 'panel', 'aria-labelledby': 'gate-h'}, h('h2', {id: 'gate-h'}, 'Couldn\'t reach the scanner'),
      h('p', {'data-slot': 'reason'}, ui.loadError), h('div', {class: 'row-inline'}, h('button', {type: 'button', class: 'btn btn-line', 'data-action': 'reload-list'}, 'Try again')));
  }
  function startPanel() {
    return h('section', {class: 'panel', 'aria-labelledby': 'new-h'}, h('h2', {id: 'new-h'}, 'Start a batch'),
      h('fieldset', {class: 'seg', 'data-action': 'condition'}, h('legend', {}, 'These parts are'),
        ['U', 'N'].map(c => h('label', {class: 'seg-opt'}, h('input', {type: 'radio', name: 'condition', value: c, checked: ui.condition === c}), c === 'U' ? 'Used' : 'New'))),
      h('div', {class: 'row-inline'}, h('button', {type: 'button', class: 'btn btn-gold', 'data-action': 'new-batch', disabled: ui.busy}, 'Start batch')));
  }
  const row = (b, top) => batchRow(b, {top, mine: b.owner.id === ui.me.user.id, showOwner: ui.all, renaming: ui.renaming === b.id, renameError: ui.renaming === b.id ? ui.renameError : null});

  function render() {
    const page = [h('h1', {tabindex: '-1'}, 'Your batches')];
    if (ui.gate !== 'ok') page.push(gatePanel());
    else {
      page.push(h('p', {class: 'status-line', role: 'status', 'data-slot': 'status'}, ui.status ?? ''));
      if (ui.loadError) page.push(h('div', {class: 'row-note tone-bad'}, h('p', {}, `Couldn't load batches. ${ui.loadError}`),
        h('div', {class: 'row-inline'}, h('button', {type: 'button', class: 'btn btn-line', 'data-action': 'reload-list'}, 'Try again'))));
      page.push(ui.open
        ? h('section', {'aria-label': 'Your open batch'}, h('ul', {class: 'plain'}, row(ui.open, true)),
          h('p', {class: 'muted'}, 'One open batch at a time. Finish it to start a new one.'))
        : startPanel());
      if (scopes().includes('batches:read_all')) page.push(h('div', {class: 'seg', role: 'group', 'aria-label': 'Whose batches'},
        h('button', {type: 'button', class: 'btn btn-line', 'data-action': 'filter-mine', 'aria-pressed': String(!ui.all)}, 'Mine'),
        h('button', {type: 'button', class: 'btn btn-line', 'data-action': 'filter-all', 'aria-pressed': String(ui.all)}, 'All sorters')));
      page.push(h('section', {'aria-labelledby': 'list-h'}, h('h2', {id: 'list-h'}, ui.all ? 'All batches' : 'Earlier batches'),
        ui.rows.length ? h('ul', {class: 'plain batch-list'}, ui.rows.map(b => row(b, false))) : h('p', {class: 'muted'}, 'No other batches yet.'),
        ui.cursor ? h('div', {class: 'row-inline'}, h('button', {type: 'button', class: 'btn btn-line', 'data-action': 'more-batches'}, 'Show more')) : null));
    }
    page.push(settingsPanel());
    put(clear(root), page);
    document.body.dataset.ready = 'true';
    if (ui.focus) { root.querySelector(ui.focus)?.focus(); ui.focus = null; }
  }

  async function start() {
    ui.busy = true; render();
    ui.startKey ??= newKey();
    const r = await createBatch({condition: ui.condition}, {key: ui.startKey});
    ui.busy = false;
    if (r.ok) { ui.startKey = null; ui.status = `Started ${r.data.name}.`; ui.focus = '.batch-row-top .batch-name'; }
    else if (r.problem.code === 'open_batch_exists') { ui.startKey = null; ui.status = 'You already have an open batch. Finish it before you start a new one.'; ui.focus = '.batch-row-top .batch-name'; }
    else { ui.status = `Couldn't start a batch. ${reason(r)}`; ui.focus = '[data-action="new-batch"]'; }
    await load(); render();
  }
  async function saveName(id, form) {
    const name = form.elements.name.value.trim();
    if (!name || name.length > 60) { ui.renameError = 'Use 1 to 60 characters.'; ui.focus = `#rename-${CSS.escape(id)}`; return render(); }
    const r = await renameBatch(id, name);
    if (!r.ok) { ui.renameError = r.status === 409 ? 'This batch is processed and can\'t be renamed.' : `Couldn't rename. ${reason(r)}`; ui.focus = `#rename-${CSS.escape(id)}`; return render(); }
    ui.renaming = null; ui.renameError = null; ui.status = `Renamed to ${r.data.name}.`;
    ui.focus = `[data-batch-id="${CSS.escape(id)}"] [data-action="rename"]`;
    await load(); render();
  }

  root.addEventListener('click', async e => {
    const el = e.target.closest('[data-action]'); if (!el || el.tagName === 'A') return;
    const id = el.closest('[data-batch-id]')?.dataset.batchId;
    switch (el.dataset.action) {
      case 'new-batch': return start();
      case 'rename': ui.renaming = id; ui.renameError = null; ui.focus = `#rename-${CSS.escape(id)}`; return render();
      case 'cancel-name': ui.renaming = null; ui.focus = `[data-batch-id="${CSS.escape(id)}"] [data-action="rename"]`; return render();
      case 'filter-all': case 'filter-mine': ui.all = el.dataset.action === 'filter-all'; ui.focus = `[data-action="${el.dataset.action}"]`; await load(); return render();
      case 'more-batches': await load({more: true}); return render();
      case 'reload-list':
        if (ui.gate !== 'ok') await signIn();
        if (ui.gate === 'ok') await load();
        ui.focus = 'h1'; return render();
      default: return undefined;
    }
  });
  root.addEventListener('submit', e => {
    e.preventDefault();
    const id = e.target.closest('[data-batch-id]')?.dataset.batchId;
    if (id) saveName(id, e.target);
  });
  root.addEventListener('change', e => {
    const a = e.target.dataset.action || '';
    if (e.target.name === 'condition') ui.condition = e.target.value;
    if (a.startsWith('setting-')) savePref(a.slice(8), e.target.value);
  });

  if (await signIn()) await load();
  render();
}
