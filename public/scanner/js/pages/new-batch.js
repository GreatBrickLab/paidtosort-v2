// NB: the New batch screen. Chris, Nov 24 9:31 AM: keep the New batch screen, but fill the empty space; 9:45 AM: step 2
// (New batch, with and without tips) is approved. It asks only Used or New; the server names the batch.
import {h, clear, put} from '../ui/dom.js';
import {listBatches, createBatch, newKey, reason} from '../api.js';
import {gatePanel, isSignedOut, whoAmI} from '../ui/gate.js';
import {batchUrl} from '../ui/batch-row.js';
import {applyTheme} from '../prefs.js';

/** "MM-DD-YY" in Chicago, the way the server names batches. */
export function chicagoDay(d = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {timeZone: 'America/Chicago', year: '2-digit', month: '2-digit', day: '2-digit'}).formatToParts(d).map(x => [x.type, x.value]));
  return `${p.month}-${p.day}-${p.year}`;
}

const TIPS = [
  ['Scan or type a drawer label', 'Everything you add goes into that drawer until you scan the next label. A new label starts a new drawer.'],
  ['Photograph the parts on a plain mat', 'Spread them out so each part gets its own box.'],
  ['Check each card, then finish', 'Your work is saved on this device first, then on the server. The line under the drawers says when everything is synced.'],
];

export async function main(root = document.querySelector('[data-slot="page"]')) {
  applyTheme();
  const ui = {gate: 'loading', why: null, me: null, open: null, condition: 'U', busy: false, error: null, key: null};

  function render() {
    const page = [h('h1', {tabindex: '-1'}, 'New batch')];
    if (ui.gate !== 'ok') page.push(gatePanel(ui.gate, ui.why));
    else if (ui.open) page.push(h('section', {class: 'panel', 'aria-labelledby': 'have-h'}, h('h2', {id: 'have-h', tabindex: '-1'}, 'You already have an open batch'),
      h('p', {}, `Finish ${ui.open.name} before you start a new one.`),
      h('div', {class: 'row-inline'}, h('a', {class: 'btn btn-gold', href: batchUrl(ui.open.id), 'data-action': 'resume'}, 'Resume ', ui.open.name),
        h('a', {class: 'btn btn-line', href: '/scanner/', 'data-action': 'back-to-batches'}, 'Back to your batches'))));
    else page.push(startPanel());
    page.push(tipsPanel());
    put(clear(root), page);
    document.body.dataset.ready = 'true';
  }
  function startPanel() {
    const first = (ui.me.user.name || '').trim().split(/\s+/)[0] || 'Batch';
    return h('section', {class: 'panel', 'aria-labelledby': 'start-h'}, h('h2', {id: 'start-h'}, 'Start a batch'),
      h('fieldset', {class: 'seg seg-big', 'data-action': 'condition'}, h('legend', {}, 'These parts are'),
        [['U', 'Used', 'From a collection or a bulk lot'], ['N', 'New', 'Never built or played with']].map(([c, word, hint]) =>
          h('label', {class: 'seg-opt'}, h('input', {type: 'radio', name: 'condition', value: c, checked: ui.condition === c}),
            h('span', {class: 'seg-text'}, h('span', {}, word), h('span', {class: 'muted seg-hint'}, hint))))),
      h('p', {class: 'muted'}, `It gets a name for you, like ${first} ${chicagoDay()}. You can rename it later.`),
      ui.error ? h('p', {class: 'row-note tone-bad', role: 'alert'}, ui.error) : null,
      h('div', {class: 'row-inline'},
        h('button', {type: 'button', class: 'btn btn-gold', 'data-action': 'new-batch', disabled: ui.busy}, ui.busy ? 'Starting…' : 'Start batch'),
        h('a', {class: 'btn btn-line', href: '/scanner/', 'data-action': 'back-to-batches'}, 'Back to your batches')));
  }
  const tipsPanel = () => h('section', {class: 'panel tips', 'aria-labelledby': 'tips-h'}, h('h2', {id: 'tips-h'}, 'How a batch works'),
    h('ol', {class: 'steps'}, TIPS.map(([t, d]) => h('li', {}, h('strong', {}, t), h('p', {class: 'muted'}, d)))));

  async function start() {
    ui.busy = true; ui.error = null; render();
    ui.key ??= newKey();
    const r = await createBatch({condition: ui.condition}, {key: ui.key});
    if (r.ok) { location.assign(batchUrl(r.data.id)); return; }
    ui.busy = false; ui.key = null;
    if (r.status === 409 && r.problem.field === 'batch') await loadOpen(); // one open batch per sorter (field key, C10)
    else if (await isSignedOut(r)) ui.gate = 'out';
    else ui.error = `Couldn't start the batch. ${reason(r)}`;
    render();
    root.querySelector(ui.open ? '#have-h' : '[data-action="new-batch"]')?.focus();
  }
  async function loadOpen() {
    const r = await listBatches({owner: 'ME', status: 'OPEN'});
    if (!r.ok) { ui.gate = await isSignedOut(r) ? 'out' : 'error'; ui.why = reason(r); return; }
    ui.open = r.data.results[0] ?? null;
  }

  root.addEventListener('click', e => {
    const el = e.target.closest('[data-action]'); if (!el || el.tagName === 'A') return;
    if (el.dataset.action === 'new-batch' && !ui.busy) start();
    if (el.dataset.action === 'reload-list') location.reload();
  });
  root.addEventListener('change', e => { if (e.target.name === 'condition') ui.condition = e.target.value; });

  const w = await whoAmI();
  Object.assign(ui, {gate: w.gate, me: w.me ?? null, why: w.why ?? null});
  if (ui.gate === 'ok') await loadOpen();
  render();
}
