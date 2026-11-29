// S2: the batch screen. One list (drawer dividers and photo rows; cards in slice 4) and the live edge below it.
// Everything shown is reduce(server events + this device's outbox) from batch-log.js; this page keeps no store of its own.
import {h, clear, put} from '../ui/dom.js';
import {getBatch, reason} from '../api.js';
import {openBatchLog} from '../batch-log.js';
import {normDrawer} from '../shared/reducer.js';
import {gatePanel, whoAmI} from '../ui/gate.js';
import {timeline} from '../ui/timeline.js';
import {nextText, syncLine, refusedRows, drawerForm} from '../ui/live-edge.js';
import {createDock} from '../ui/capture-dock.js';
import {syncText} from '../batch-log.js';
import {applyTheme} from '../prefs.js';

const STATUS = {open: 'Open', finished: 'Finished', processed: 'Processed'};
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const BAD_LABEL = 'A drawer label uses letters, numbers, spaces, dots, dashes or underscores, up to 24 characters.';

export async function main(root = document.querySelector('[data-slot="page"]')) {
  applyTheme();
  const id = new URLSearchParams(location.search).get('id') ?? '';
  const done = () => { document.body.dataset.ready = 'true'; };
  const stop = node => { put(clear(root), h('h1', {tabindex: '-1'}, 'Batch'), node); done(); };

  const w = await whoAmI();
  if (w.gate !== 'ok') return stop(gatePanel(w.gate, w.why));
  const b = await getBatch(id);
  if (!b.ok) return stop(b.status === 404 || b.status === 400 ? gatePanel('missing') : b.status === 401 ? gatePanel('out') : gatePanel('error', reason(b)));
  const owner = b.data.owner;
  const mine = owner.id === w.me.user.id;

  const slots = {head: h('div', {class: 'stack-sm'}), list: h('section', {'aria-labelledby': 'drawers-h'}), next: h('div'), sync: h('div'), refused: h('div')};
  const status = h('p', {class: 'status-line', role: 'status', 'data-slot': 'status'});
  const form = drawerForm();
  const dockSlot = h('div');
  const edge = h('section', {class: 'panel live-edge', 'aria-labelledby': 'next-h'}, h('h2', {id: 'next-h'}, 'Next'), slots.next, form, status, dockSlot, slots.refused, slots.sync);
  put(clear(root), slots.head, slots.list, edge);
  const input = form.querySelector('#drawer-code'); const err = form.querySelector('#drawer-err');
  const top = document.querySelector('[data-slot="sync-top"]');
  const seen = new Map();
  const swap = (key, sig, el, build) => { if (seen.get(key) === sig) return; seen.set(key, sig); put(clear(el), build()); };

  let log = null; let dock = null;
  function render() {
    const st = log.state(); const s = log.status();
    if (s.gone) { log.close(); return stop(gatePanel('missing')); }
    const ro = st.status !== 'open' ? `This batch is ${st.status}. Nothing more can be added.` : !mine ? `This is ${owner.name}'s batch. Only they can add to it.` : null;
    document.title = `${st.name} · Part Scanner`;
    document.querySelector('[data-slot="crumb"]').textContent = st.name;
    swap('head', JSON.stringify([st.name, st.status, st.condition, st.drawers.length]), slots.head, () => [
      h('div', {class: 'row-inline'}, h('h1', {tabindex: '-1'}, st.name), h('span', {class: `status status-${st.status}`}, STATUS[st.status] ?? st.status)),
      h('p', {class: 'muted'}, [st.condition === 'N' ? 'New' : 'Used', plural(st.drawers.length, 'drawer'), mine ? null : owner.name].filter(Boolean).join(' · ')),
      h('div', {class: 'row-inline'}, h('a', {class: 'btn btn-line', href: '/scanner/', 'data-action': 'back-to-batches'}, 'Back to your batches'))]);
    const inMemory = st.photo_list.filter(p => dock.cropsFor(p.id)).map(p => p.id);
    swap('list', JSON.stringify([st.drawers, st.current_drawer, st.photo_list, inMemory]), slots.list, () => [h('h2', {id: 'drawers-h'}, 'Drawers'), timeline(st, dock.cropsFor)]);
    swap('next', `${ro}|${st.current_drawer}`, slots.next, () => h('p', {'data-slot': 'next'}, nextText(st, ro)));
    form.hidden = !!ro;
    dockSlot.hidden = !!ro;
    if (!ro) dock.render(); else dock.stop();
    swap('sync', JSON.stringify(syncText(s)), slots.sync, () => syncLine(s));
    swap('refused', JSON.stringify(s.rejected.map(x => x.client_event_id)), slots.refused, () => refusedRows(s.rejected));
    top.textContent = syncText(s).text;
    done();
  }

  function badLabel(msg) {
    err.textContent = msg; err.hidden = !msg;
    if (msg) { input.setAttribute('aria-invalid', 'true'); input.setAttribute('aria-describedby', 'drawer-help drawer-err'); }
    else { input.removeAttribute('aria-invalid'); input.setAttribute('aria-describedby', 'drawer-help'); }
  }
  async function openDrawer(raw) {
    const code = normDrawer(raw);
    if (!code) { badLabel(BAD_LABEL); input.focus(); return; }
    badLabel(null);
    const st = log.state();
    input.value = ''; input.focus();
    if (st.current_drawer === code) { status.textContent = `Drawer ${code} is already open.`; return; }
    status.textContent = st.drawers.some(d => d.code === code) ? `Back in drawer ${code}.` : `Drawer ${code} started.`;
    await log.append('drawer.opened', {code});
  }
  form.addEventListener('submit', e => { e.preventDefault(); openDrawer(input.value); });
  root.addEventListener('click', e => {
    const el = e.target.closest('[data-action]'); if (!el || el.tagName === 'A') return;
    if (el.dataset.action === 'retry-sync') log.retryNow();
    if (el.dataset.action === 'dismiss-rejected') { log.dismissRejected(); input.focus(); }
    if (el.dataset.action === 'reload-list') location.reload();
  });

  log = await openBatchLog(id, {user: w.me.user, onChange: () => log && dock && render()});
  dock = createDock({log, onLabel: openDrawer, blocked: () => (!log.state().current_drawer ? 'Scan the drawer label first. Every photo goes into that drawer.'
    : !log.status().online ? 'Offline: taking photos is paused. Everything already done is kept on this device.' : null)});
  put(dockSlot, dock.el);
  addEventListener('online', () => log.setOnline(true));
  addEventListener('offline', () => log.setOnline(false));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') log.sync(); });
  addEventListener('pagehide', () => { dock.stop(); log.close(); });
  render();
  if (!form.hidden) input.focus();
}
