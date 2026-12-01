// S1: the batch list, first screen of the scanner (Chris, Nov 23 9:08 AM). Open batch on top; one open batch per sorter.
// Starting a batch is its own screen (new-batch.js), per Chris's Nov 24 9:31 AM answer: keep the New batch screen.
// Everything shown comes from the scanner API; this page keeps no store of its own.
import {h, clear, put} from '../ui/dom.js';
import {listBatches, renameBatch, reason} from '../api.js';
import {batchRow} from '../ui/batch-row.js';
import {settingsPanel} from '../ui/settings.js';
import {gatePanel, isSignedOut, whoAmI} from '../ui/gate.js';
import {applyTheme, savePref} from '../prefs.js';

export async function main(root = document.querySelector('[data-slot="page"]')) {
  applyTheme();
  const ui = {gate: 'loading', me: null, open: null, rows: [], nextPage: null, all: false, status: null, loadError: null,
    renaming: null, renameError: null, focus: null};
  const scopes = () => ui.me?.key.scopes ?? [];

  async function signIn() {
    const w = await whoAmI();
    ui.gate = w.gate; ui.me = w.me ?? null; ui.loadError = w.why ?? null;
    return w.gate === 'ok';
  }
  async function load({more = false} = {}) {
    const owner = ui.all ? 'ALL' : 'ME';
    const [open, list] = await Promise.all([
      more ? {ok: true, data: {results: ui.open ? [ui.open] : []}} : listBatches({owner: 'ME', status: 'OPEN'}),
      listBatches({owner, page: more ? ui.nextPage : undefined})]);
    const bad = [open, list].find(r => !r.ok);
    if (bad && await isSignedOut(bad)) { ui.gate = 'out'; return; }
    if (bad) { ui.loadError = reason(bad); return; }
    ui.loadError = null;
    ui.open = open.data.results[0] ?? null;
    const fresh = list.data.results.filter(b => b.id !== ui.open?.id);
    ui.rows = more ? [...ui.rows, ...fresh] : fresh;
    ui.nextPage = list.data.page.links.next ? list.data.page.number + 1 : null;
  }

  function startRow() {
    return h('section', {class: 'panel', 'aria-labelledby': 'new-h'}, h('h2', {id: 'new-h'}, 'No open batch'),
      h('p', {}, 'Start a batch to scan drawers and parts into it.'),
      h('div', {class: 'row-inline'}, h('a', {class: 'btn btn-gold', href: '/scanner/new', 'data-action': 'start-new'}, 'New batch')));
  }
  const row = (b, top) => batchRow(b, {top, mine: b.owner.id === ui.me.user.id, showOwner: ui.all, renaming: ui.renaming === b.id, renameError: ui.renaming === b.id ? ui.renameError : null});

  function render() {
    const page = [h('h1', {tabindex: '-1'}, 'Your batches')];
    if (ui.gate !== 'ok') page.push(gatePanel(ui.gate, ui.loadError));
    else {
      page.push(h('p', {class: 'status-line', role: 'status', 'data-slot': 'status'}, ui.status ?? ''));
      if (ui.loadError) page.push(h('div', {class: 'row-note tone-bad'}, h('p', {}, `Couldn't load batches. ${ui.loadError}`),
        h('div', {class: 'row-inline'}, h('button', {type: 'button', class: 'btn btn-line', 'data-action': 'reload-list'}, 'Try again'))));
      page.push(ui.open
        ? h('section', {'aria-label': 'Your open batch'}, h('ul', {class: 'plain'}, row(ui.open, true)),
          h('p', {class: 'muted'}, 'One open batch at a time. Finish it to start a new one.'))
        : startRow());
      if (scopes().includes('batches:read_all')) page.push(h('div', {class: 'row-inline'},
        h('div', {class: 'seg', role: 'group', 'aria-label': 'Whose batches'},
          h('button', {type: 'button', class: 'btn btn-line', 'data-action': 'filter-mine', 'aria-pressed': String(!ui.all)}, 'Mine'),
          h('button', {type: 'button', class: 'btn btn-line', 'data-action': 'filter-all', 'aria-pressed': String(ui.all)}, 'All sorters')),
        h('a', {class: 'btn btn-line', href: '/scanner/finds', 'data-action': 'held-figs'}, 'Finds')));
      page.push(h('section', {'aria-labelledby': 'list-h'}, h('h2', {id: 'list-h'}, ui.all ? 'All batches' : 'Earlier batches'),
        ui.rows.length ? h('ul', {class: 'plain batch-list'}, ui.rows.map(b => row(b, false))) : h('p', {class: 'muted'}, 'No other batches yet.'),
        ui.nextPage ? h('div', {class: 'row-inline'}, h('button', {type: 'button', class: 'btn btn-line', 'data-action': 'more-batches'}, 'Show more')) : null));
    }
    page.push(settingsPanel(ui.me?.user.role));
    put(clear(root), page);
    document.body.dataset.ready = 'true';
    if (ui.focus) { root.querySelector(ui.focus)?.focus(); ui.focus = null; }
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
    if (a.startsWith('setting-')) savePref(a.slice(8), e.target.value, ui.me?.user.role);
  });

  if (await signIn()) await load();
  render();
}
