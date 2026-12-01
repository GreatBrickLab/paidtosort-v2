// Finds for team and admin: Held figs, Wanted found and Pieces found (for held figs). A sorter gets the closed panel and no request.
// Neither list has an amount. Order refs show only here, and only for an open-order find.
import {h, clear, put} from '../ui/dom.js';
import {swatch} from '../ui/card.js';
import {foundLine, heldText} from '../ui/fig-match.js';
import {listFinds, reason} from '../api.js';
import {gatePanel, isSignedOut, whoAmI} from '../ui/gate.js';
import {applyTheme} from '../prefs.js';

const TABS = [{id: 'held', label: 'Held figs', type: 'HELD'}, {id: 'wanted', label: 'Wanted found', type: 'PARTS_WE_NEED'}, {id: 'completion', label: 'Pieces found', type: 'FIG_COMPLETION'}];
const EMPTY = {held: 'No held figs.', wanted: 'No wanted parts found.', completion: 'No pieces found for held figs.'};
const HELD = {missing_piece: 'Held: a piece is missing'}; // a find's reason is free text in the API (not a choice), as stored
const day = t => new Date(t).toLocaleDateString('en-US', {month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/Chicago'});
const canSee = me => (me?.key.scopes ?? []).includes('batches:read_all');
const tabOf = id => TABS.find(t => t.id === id) ?? TABS[0];

export async function main(root = document.querySelector('[data-slot="page"]')) {
  applyTheme();
  const ui = {gate: 'loading', me: null, tab: 'held', rows: [], nextPage: null, loadError: null, focus: null};

  async function signIn() {
    const w = await whoAmI();
    ui.gate = w.gate; ui.me = w.me ?? null; ui.loadError = w.why ?? null;
    return w.gate === 'ok';
  }
  async function load({more = false} = {}) {
    const r = await listFinds(tabOf(ui.tab).type, {page: more ? ui.nextPage : undefined});
    if (await isSignedOut(r)) { ui.gate = 'out'; return; }
    if (r.status === 403) { ui.gate = 'closed'; ui.rows = []; return; } // signed in, not allowed (never read from `need`)
    if (!r.ok) { ui.loadError = reason(r); return; }
    ui.loadError = null;
    ui.rows = more ? [...ui.rows, ...r.data.results] : r.data.results;
    ui.nextPage = r.data.page.links.next ? r.data.page.number + 1 : null;
  }

  function row(f) {
    const title = f.partNo ? [h('span', {class: 'mono part-no'}, f.partNo), f.name ? [' ', h('span', {class: 'part-name'}, f.name)] : null] : (f.name || 'Held fig');
    const dot = Number.isInteger(f.colorId) && f.colorId > 0 ? swatch(f.colorId) : null;
    const why = ui.tab === 'wanted' ? (f.reason === 'order' ? 'An open order needs this part.' : 'Parts We Need')
      : ui.tab === 'completion' ? `Piece found for held fig ${f.figName}` : (heldText({missingPieces: f.missingPieces}) ?? HELD[f.reason] ?? 'Held');
    return h('li', {class: 'batch-row', 'data-card': f.cardId},
      h('h2', {class: 'batch-name'}, dot, dot ? ' ' : null, title),
      h('p', {}, why),
      f.orderRef ? h('p', {class: 'mono'}, f.orderRef) : null,
      h('p', {class: 'muted'}, [`${f.figBatchId ? 'Piece in drawer' : 'Drawer'} ${f.drawerCode}`, f.batchName, day(f.at)].filter(Boolean).join(' · ')),
      ...(f.missingFound ?? []).map(m => h('p', {class: 'muted', 'data-slot': 'missing-found'}, foundLine(m))),
      f.figBatchId ? h('p', {class: 'muted'}, [`Fig in drawer ${f.figDrawerCode}`, f.figBatchName].join(' · ')) : null,
      h('div', {class: 'row-inline'}, h('a', {class: 'btn btn-line', href: `/scanner/batch?id=${encodeURIComponent(f.batchId)}`, 'data-action': 'open-find'},
        'Open', h('span', {class: 'sr-only'}, ` ${f.name || f.partNo || 'find'} in ${f.batchName}`))));
  }
  function closed() {
    return h('section', {class: 'panel', 'aria-labelledby': 'finds-closed'},
      h('h2', {id: 'finds-closed'}, 'Held figs is for the team'),
      h('p', {}, 'This list is for the team and admins.'),
      h('div', {class: 'row-inline'}, h('a', {class: 'btn btn-line', href: '/scanner/', 'data-action': 'back-to-batches'}, 'Back to your batches')));
  }
  function tabs() {
    return h('div', {class: 'seg tabs-strip', role: 'tablist', 'aria-label': 'Which finds'}, TABS.map(t =>
      h('button', {type: 'button', class: 'btn btn-line', role: 'tab', id: `finds-tab-${t.id}`, 'data-action': 'finds-tab', 'data-index': t.id,
        'aria-selected': String(ui.tab === t.id), 'aria-controls': 'finds-panel'}, t.label)));
  }
  function render() {
    const page = [h('h1', {tabindex: '-1'}, 'Finds')];
    if (ui.gate === 'closed') page.push(closed());
    else if (ui.gate !== 'ok') page.push(gatePanel(ui.gate, ui.loadError));
    else {
      page.push(tabs());
      if (ui.loadError) page.push(h('div', {class: 'row-note tone-bad'}, h('p', {}, `Couldn't load finds. ${ui.loadError}`),
        h('div', {class: 'row-inline'}, h('button', {type: 'button', class: 'btn btn-line', 'data-action': 'reload-list'}, 'Try again'))));
      const empty = EMPTY[ui.tab];
      page.push(h('section', {id: 'finds-panel', role: 'tabpanel', 'aria-labelledby': `finds-tab-${ui.tab}`},
        ui.rows.length ? h('ul', {class: 'plain'}, ui.rows.map(row)) : h('p', {class: 'muted'}, empty),
        ui.nextPage ? h('div', {class: 'row-inline'}, h('button', {type: 'button', class: 'btn btn-line', 'data-action': 'more-finds'}, 'Show more')) : null));
    }
    put(clear(root), page);
    document.body.dataset.ready = 'true';
    if (ui.focus) { root.querySelector(ui.focus)?.focus(); ui.focus = null; }
  }

  root.addEventListener('click', async e => {
    const el = e.target.closest('[data-action]'); if (!el || el.tagName === 'A') return;
    if (el.dataset.action === 'finds-tab' && canSee(ui.me)) {
      const next = tabOf(el.dataset.index).id;
      if (next === ui.tab) return;
      ui.tab = next; ui.nextPage = null; ui.rows = []; ui.loadError = null;
      await load(); ui.focus = `#finds-tab-${ui.tab}`; return render();
    }
    if (el.dataset.action === 'more-finds' && canSee(ui.me)) { await load({more: true}); return render(); }
    if (el.dataset.action === 'reload-list') {
      if (ui.gate !== 'ok') await signIn();
      if (ui.gate === 'ok' && canSee(ui.me)) await load();
      else if (ui.gate === 'ok') ui.gate = 'closed';
      ui.focus = 'h1'; return render();
    }
  });

  if (await signIn()) {
    if (canSee(ui.me)) await load();
    else ui.gate = 'closed';
  }
  render();
}
