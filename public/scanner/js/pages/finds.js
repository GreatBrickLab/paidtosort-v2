// Held figs: the finds list (type=held) for team and admin. A sorter gets the closed panel and no request.
// The find has no amount fields, so this page shows none.
import {h, clear, put} from '../ui/dom.js';
import {swatch} from '../ui/card.js';
import {listFinds, reason} from '../api.js';
import {gatePanel, whoAmI} from '../ui/gate.js';
import {applyTheme} from '../prefs.js';

const REASON = {missing_piece: 'Held: a piece is missing'};
const day = t => new Date(t).toLocaleDateString('en-US', {month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/Chicago'});
const canSee = me => (me?.key.scopes ?? []).includes('batches:read_all');

export async function main(root = document.querySelector('[data-slot="page"]')) {
  applyTheme();
  const ui = {gate: 'loading', me: null, rows: [], cursor: null, loadError: null, focus: null};

  async function signIn() {
    const w = await whoAmI();
    ui.gate = w.gate; ui.me = w.me ?? null; ui.loadError = w.why ?? null;
    return w.gate === 'ok';
  }
  async function load({more = false} = {}) {
    const r = await listFinds('held', {cursor: more ? ui.cursor : undefined});
    if (r.status === 401) { ui.gate = 'out'; return; }
    if (r.status === 403 || (!r.ok && r.problem?.need === 'batches:read_all')) { ui.gate = 'closed'; ui.rows = []; return; }
    if (!r.ok) { ui.loadError = reason(r); return; }
    ui.loadError = null;
    ui.rows = more ? [...ui.rows, ...r.data.data] : r.data.data;
    ui.cursor = r.data.has_more ? r.data.next_cursor : null;
  }

  function row(f) {
    const title = f.part_no ? [h('span', {class: 'mono part-no'}, f.part_no), f.name ? [' ', h('span', {class: 'part-name'}, f.name)] : null] : (f.name || 'Held fig');
    const dot = Number.isInteger(f.color_id) && f.color_id > 0 ? swatch(f.color_id) : null;
    return h('li', {class: 'batch-row', 'data-card': f.card_id},
      h('h2', {class: 'batch-name'}, dot, dot ? ' ' : null, title),
      h('p', {}, REASON[f.reason] || 'Held'),
      h('p', {class: 'muted'}, [`Drawer ${f.drawer_code}`, f.batch_name, day(f.at)].filter(Boolean).join(' · ')),
      h('div', {class: 'row-inline'}, h('a', {class: 'btn btn-line', href: `/scanner/batch?id=${encodeURIComponent(f.batch_id)}`, 'data-action': 'open-find'},
        'Open', h('span', {class: 'sr-only'}, ` ${f.name || f.part_no || 'held fig'} in ${f.batch_name}`))));
  }
  function closed() {
    return h('section', {class: 'panel', 'aria-labelledby': 'finds-closed'},
      h('h2', {id: 'finds-closed'}, 'Held figs is for the team'),
      h('p', {}, 'This list is for the team and admins.'),
      h('div', {class: 'row-inline'}, h('a', {class: 'btn btn-line', href: '/scanner/', 'data-action': 'back-to-batches'}, 'Back to your batches')));
  }
  function render() {
    const page = [h('h1', {tabindex: '-1'}, 'Held figs')];
    if (ui.gate === 'closed') page.push(closed());
    else if (ui.gate !== 'ok') page.push(gatePanel(ui.gate, ui.loadError));
    else {
      if (ui.loadError) page.push(h('div', {class: 'row-note tone-bad'}, h('p', {}, `Couldn't load held figs. ${ui.loadError}`),
        h('div', {class: 'row-inline'}, h('button', {type: 'button', class: 'btn btn-line', 'data-action': 'reload-list'}, 'Try again'))));
      page.push(h('section', {'aria-label': 'Held figs'},
        ui.rows.length ? h('ul', {class: 'plain'}, ui.rows.map(row)) : h('p', {class: 'muted'}, 'No held figs.'),
        ui.cursor ? h('div', {class: 'row-inline'}, h('button', {type: 'button', class: 'btn btn-line', 'data-action': 'more-finds'}, 'Show more')) : null));
    }
    put(clear(root), page);
    document.body.dataset.ready = 'true';
    if (ui.focus) { root.querySelector(ui.focus)?.focus(); ui.focus = null; }
  }

  root.addEventListener('click', async e => {
    const el = e.target.closest('[data-action]'); if (!el || el.tagName === 'A') return;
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
