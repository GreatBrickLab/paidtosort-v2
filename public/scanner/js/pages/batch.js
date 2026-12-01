// S2: the batch screen. One list (drawer dividers, photo rows and their cards) and the live edge below it.
// The batch is reduce(server events + this device's outbox) from batch-log.js; cards are the server's card views with this
// device's waiting card events laid on top (shared/cards.js). Card taps are events in the same outbox, so they work offline.
import {h, clear, put} from '../ui/dom.js';
import {getBatch, holdFig, partOutFig, undoPartOut, useForFig, reason, stickyAction, SLOW_CONNECTION} from '../api.js';
import {missingFrom} from '../ui/fig-match.js';
import {keepPlan, LANDED} from '../action-retry.js';
import {createFigNamer, stayedPart, NO_FIG} from '../fig-name.js';
import {openBatchLog} from '../batch-log.js';
import {drawerCodeProblem, drawerKey, drawerLabel} from '../shared/reducer.js';
import {gatePanel, isSignedOut, whoAmI} from '../ui/gate.js';
import {timeline, listOrder} from '../ui/timeline.js';
import {overlay, isDecided} from '../shared/cards.js';
import {createCardStore} from '../card-store.js';
import {createIdentifyQueue} from '../identify-queue.js';
import {guessFromBlob} from '../shared/color-guess.js';
import {nextText, syncLine, refusedRows, drawerForm} from '../ui/live-edge.js';
import {createDock} from '../ui/capture-dock.js';
import {syncText} from '../batch-log.js';
import {applyTheme, loadPrefs} from '../prefs.js';
import {createFinishFlow} from '../finish-flow.js';
import {finishRow, finishedPanel} from '../ui/finish.js';

const STATUS = {open: 'Open', finished: 'Finished', processed: 'Processed'};
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const BAD_LABEL = {
  drawer_code_too_long: 'That location code is too long (128 characters at most).',
  drawer_code_invalid_character: 'That location code has a character that can\'t be used.',
  drawer_code_blank: 'Type or scan a location code.',
};

export async function main(root = document.querySelector('[data-slot="page"]')) {
  applyTheme();
  const id = new URLSearchParams(location.search).get('id') ?? '';
  const done = () => { document.body.dataset.ready = 'true'; };
  const stop = node => { root.classList.remove('batch-layout'); put(clear(root), h('h1', {tabindex: '-1'}, 'Batch'), node); done(); };

  const w = await whoAmI();
  if (w.gate !== 'ok') return stop(gatePanel(w.gate, w.why));
  const b = await getBatch(id);
  if (!b.ok) return stop(b.status === 404 || b.status === 400 ? gatePanel('missing') : await isSignedOut(b) ? gatePanel('out') : gatePanel('error', reason(b)));
  const owner = b.data.owner;
  const mine = owner.id === w.me.user.id;

  const slots = {head: h('div', {class: 'stack-sm'}), finished: h('div'), finish: h('div'), list: h('section', {'aria-labelledby': 'drawers-h'}), next: h('div'), sync: h('div'), refused: h('div')};
  const status = h('p', {class: 'status-line', role: 'status', 'data-slot': 'status'});
  const form = drawerForm();
  const dockSlot = h('div');
  const edge = h('section', {class: 'panel live-edge', 'aria-labelledby': 'next-h'}, h('h2', {id: 'next-h'}, 'Next'), slots.next, slots.finish, form, status, dockSlot, slots.refused, slots.sync);
  root.classList.add('batch-layout'); // at 1100 px and up: the list on the left, the live edge beside it (QA 03fdd52f: 1280 used only 860 px)
  put(clear(root), slots.head, slots.finished, slots.list, edge);
  const input = form.querySelector('#drawer-code'); const err = form.querySelector('#drawer-err');
  const top = document.querySelector('[data-slot="sync-top"]');
  const seen = new Map();
  const swap = (key, sig, el, build) => { if (seen.get(key) === sig) return false; seen.set(key, sig); put(clear(el), build()); return true; };
  // Re-rendering the list must not lose the sorter's place: the same control (or its card's heading) gets focus back.
  const focusKey = () => { const a = document.activeElement?.closest?.('[data-card],[data-job]'); return a && slots.list.contains(a) ? {card: a.dataset.card, job: a.dataset.job, action: document.activeElement.dataset.action, color: document.activeElement.dataset.color} : null; };
  function refocus(k) {
    if (!k) return;
    const scope = k.card ? `[data-card="${CSS.escape(k.card)}"]` : `[data-job="${CSS.escape(k.job)}"]`;
    // A color from the More colors grid is gone once picked: focus goes to the chip that now shows it as pressed.
    // Closing a card puts focus on its row's open button; a quick Approve leaves it on that card's done row (6e.1).
    const act = k.action === 'grid-color' ? 'color' : k.action === 'collapse' ? 'expand' : k.action;
    const hue = k.color === undefined ? '' : `[data-color="${CSS.escape(k.color)}"]`;
    const el = slots.list.querySelector(`${scope}[data-action="${act}"]${hue}:not([disabled])`) ?? slots.list.querySelector(`#card-h-${CSS.escape(k.card ?? '')}`)
      ?? slots.list.querySelector(`${scope} [data-action]:not([disabled])`);
    el?.focus({preventScroll: true});
  }
  function focusCard(id) { requestAnimationFrame(() => { const el = document.getElementById(`card-h-${id}`); el?.scrollIntoView({block: 'nearest'}); el?.focus({preventScroll: true}); }); }

  let log = null; let dock = null; let store = null; let queue = null; let openId = null; let shut = null; let cards = []; let nextId = null;
  const scopes = w.me.key?.scopes ?? [];
  const who = {mine, canExport: scopes.includes('exports:create'), canProcess: scopes.includes('batches:process')};
  const showCard = cid => { if (!cid) return; openId = cid; shut = null; render(); focusCard(cid); };
  const flow = createFinishFlow({id, log: {retryNow: () => log.retryNow(), status: () => log.status()}, onChange: () => ready() && render(), focusCard: showCard});
  flow.state.info = b.data; flow.state.seen = b.data.status;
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
    cards = overlay(listOrder(st, store.list()), [...log.eventsAfter(store.loadedSeq()), ...log.waitingEvents()]);
    const open = cards.filter(c => !isDecided(c));
    nextId = open.some(c => c.id === openId) ? openId : open[0]?.id ?? null;
    const openCard = shut && shut === nextId ? null : nextId; // the open card, unless the sorter closed it (screen only)
    const jobs = queue.jobs();
    const keep = focusKey();
    const changed = swap('list', JSON.stringify([st.drawers, st.current_drawer, st.photo_list, inMemory, cards, jobs, openCard, ro, figBusy, figNotes, [...figTried], [...piecesOpen], [...moreOpen], [...holdOpen].map(([k, v]) => [k, [...v]])]), slots.list,
      () => [h('h2', {id: 'drawers-h'}, 'Drawers'), timeline(st, dock.cropsFor, {cards, jobs, nextId: openCard, ro: Boolean(ro), figBusy, figs: figNotes, figTried, piecesOpen, moreOpen, holdOpen})]);
    if (changed) refocus(keep);
    swap('next', `${ro}|${st.current_drawer}`, slots.next, () => h('p', {'data-slot': 'next'}, nextText(st, ro)));
    flow.sawStatus(st.status);
    const fs = flow.state;
    swap('finish', JSON.stringify([ro, cards.map(c => [c.state, isDecided(c)]), jobs.map(j => [j.state, j.cardId]), fs.busy, fs.message, fs.tone]), slots.finish,
      () => finishRow({cards, jobs, ro: Boolean(ro), state: fs}));
    const inPanel = slots.finished.contains(document.activeElement) ? document.activeElement : null;
    const was = inPanel && (inPanel.id ? `#${inPanel.id}` : inPanel.dataset.action ? `[data-action="${inPanel.dataset.action}"]` : null);
    const shown = swap('finished', JSON.stringify([st.status, fs.busy, fs.message, fs.summary, fs.info, fs.files, fs.notNow]), slots.finished,
      () => (st.status === 'open' ? null : finishedPanel({status: st.status, state: fs, who})));
    if (shown && st.status !== 'open' && (fs.focusDone || was)) {
      fs.focusDone = false;
      (was && slots.finished.querySelector(`${was}:not([disabled])`) || slots.finished.querySelector('#finished-h'))?.focus();
    }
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
    if (msg) status.textContent = ''; // a new error replaces the last "Drawer … started." line (QA 66bd41c N2)
    if (msg) { input.setAttribute('aria-invalid', 'true'); input.setAttribute('aria-describedby', 'drawer-help drawer-err'); }
    else { input.removeAttribute('aria-invalid'); input.setAttribute('aria-describedby', 'drawer-help'); }
  }
  async function openDrawer(raw) {
    // The typed text stays in the field with the reason; nothing is sent (LOCK drawer-code-no-silent-drop).
    const why = drawerCodeProblem(raw);
    if (why) { badLabel(BAD_LABEL[why]); input.focus(); return; }
    const code = drawerKey(raw);
    badLabel(null);
    const st = log.state();
    input.value = ''; input.focus();
    // Shown as first typed (QA 66bd41c N1); the folded key only matches.
    const typed = String(raw).trim().replace(/\s+/g, ' ');
    if (st.current_drawer === code) { status.textContent = `Drawer ${drawerLabel(st, code)} is already open.`; return; }
    status.textContent = st.drawers.some(d => d.code === code) ? `Back in drawer ${drawerLabel(st, code)}.` : `Drawer ${typed} started.`;
    await log.append('drawer.opened', {code: raw}); // stored exactly as typed; the server keys it
  }
  form.addEventListener('submit', e => { e.preventDefault(); openDrawer(input.value); });
  root.addEventListener('click', e => {
    const el = e.target.closest('[data-action]'); if (!el || el.tagName === 'A') return;
    if (el.dataset.action === 'retry-sync') log.retryNow();
    if (el.dataset.action === 'dismiss-rejected') { log.dismissRejected(); input.focus(); }
    if (el.dataset.action === 'reload-list') location.reload();
    if (el.dataset.action === 'next-card') showCard(cards.find(c => !isDecided(c))?.id);
    if (el.dataset.action === 'next-hand') showCard(cards.find(c => !isDecided(c) && c.state === 'check_by_hand')?.id);
    if (el.dataset.action === 'finish') flow.finish();
    if (el.dataset.action === 'reopen-batch') flow.reopen().then(() => { if (log.state().status === 'open') input.focus(); });
    if (el.dataset.action === 'export-bsx') flow.exportAs('bsx');
    if (el.dataset.action === 'export-csv') flow.exportAs('csv');
    if (el.dataset.action === 'mark-processed') flow.process();
    if (el.dataset.action === 'processed-not-now') flow.notNow();
    const card = cards.find(c => c.id === el.dataset.card);
    if (el.dataset.action === 'retry-identify') queue.retry(el.dataset.card ?? el.dataset.job);
    if (card) cardAction(el.dataset.action, card, el);
  });
  async function cardAction(a, c, el) {
    const decide = async state => { const wasNext = c.id === nextId; if (wasNext || c.id === openId) openId = null; shut = null; await log.append('card.decided', {card_id: c.id, state}); if (wasNext && nextId) focusCard(nextId); };
    const edit = (field, to) => log.append('card.edited', {card_id: c.id, field, to});
    if (a === 'approve') decide('approved');
    if (a === 'keep-fig') keepFig(c);
    if (a === 'part-out') figRoute(c, 'part-out', key => partOutFig(c.id, {key}), r => r.data?.pieces?.[0]?.id);
    if (a === 'hold-fig') { if (c.fig_pieces?.length) { holdOpen.set(c.id, new Set()); render(); } else figRoute(c, 'hold', key => holdFig(c.id, {key})); }
    if (a === 'missing-piece') { const s = holdOpen.get(c.id); const i = Number(el.dataset.index); if (s && !s.delete(i)) s.add(i); render(); }
    if (a === 'hold-confirm') { const m = missingFrom(c, holdOpen.get(c.id) ?? new Set()); if (m.length) figRoute(c, 'hold-named', key => holdFig(c.id, {key}, m)); }
    if (a === 'hold-unsure') figRoute(c, 'hold', key => holdFig(c.id, {key}));
    if (a === 'use-for-fig' && c.fig_match) figRoute(c, 'use-for-fig', key => useForFig(c.id, c.fig_match, {key}));
    if (a === 'undo-part-out') figRoute(c, 'undo-part-out', key => undoPartOut(c.id, {key}), () => c.id);
    if (a === 'drop') decide('dropped');
    if (a === 'unknown') decide('unknown');
    if (a === 'set-aside') decide('set_aside');
    if (a === 'undo' || a === 'reopen') log.append('card.reopened', {card_id: c.id});
    if (a === 'qty-minus' && c.qty > 1) edit('qty', c.qty - 1);
    if (a === 'qty-plus' && c.qty < 9999) edit('qty', c.qty + 1);
    if (a === 'color' || a === 'grid-color') { moreOpen.delete(c.id); edit('color_id', Number(el.dataset.color)); }
    if (a === 'more-colors') { if (!moreOpen.delete(c.id)) moreOpen.add(c.id); render(); }
    if (a === 'pick') edit('pick', Number(el.dataset.index));
    if (a === 'expand') { openId = c.id; shut = null; render(); focusCard(c.id); }
    if (a === 'collapse') { shut = c.id; render(); }
    if (a === 'fig-pieces') { if (!piecesOpen.delete(c.id)) piecesOpen.add(c.id); render(); }
    if (a === 'name-as-fig') askFig(c);
  }
  async function askFig(c) {
    if (figBusy) return;
    const blob = dock.cropsFor(c.photo_id)?.[c.box - 1]?.blob;
    if (!blob) { figNotes[c.id] = 'The picture isn\'t on this device any more, so this box can\'t be named again.'; render(); return; }
    if (!log.status().online) { figNotes[c.id] = 'Naming this as a minifig needs the server. Try again when you are back online.'; render(); return; }
    figBusy = c.id; delete figNotes[c.id]; render();
    const r = await nameFig(c.id, blob);
    figBusy = null;
    if (stayedPart(r)) { figTried.add(c.id); figNotes[c.id] = NO_FIG; await store.refresh(); render(); return; }
    if (!r.ok) {
      figNotes[c.id] = r.problem?.code === 'timeout' ? 'Slow connection, still saving. Try again.'
        : r.status === 0 ? 'Naming this as a minifig needs the server. Try again when you are back online.' : figSay(r);
      render(); return;
    }
    await store.refresh(); log.sync(); openId = c.id; render(); focusCard(c.id);
  }

  // Part out and Hold are their own routes: the event log refuses a decision that carries held, or that makes new cards (route_only).
  const FIG_PROBLEM = {
    not_a_minifig: 'This card is not a minifig.',
    decision_not_allowed: 'That choice is not allowed for this card right now.',
    fig_in_flight: 'Still looking for a minifig. Wait a moment, then tap again.',
    invalid_request: 'This fig has no known pieces, so it cannot be parted out.',
    no_fig_match: 'This piece no longer finishes that held fig. Keep it as a part or set it aside.',
  };
  const moreOpen = new Set(); // screen-only: opening the all-colors grid writes nothing; picking a color closes it
  const piecesOpen = new Set(); // screen-only: opening a fig's piece list writes nothing (L-54)
  const holdOpen = new Map(); // screen-only: card id → the chosen missing-piece indexes, until Hold is tapped (L-56)
  let figBusy = null; const figNotes = {}; const sticks = new Map();
  const stick = (name, cardId) => { const id = `${name}:${cardId}`; return sticks.get(id) ?? sticks.set(id, stickyAction()).get(id); };
  const figTried = new Set();
  const nameFig = createFigNamer({landed: cid => landed('as-fig', cid)()});
  const freshCard = async cid => { await store.refresh(); return store.list().find(x => x.id === cid); };
  const landed = (name, cid) => async () => LANDED[name](await freshCard(cid));
  const figSay = r => (r.problem?.code === 'timeout' ? reason(r)
    : r.problem?.code === 'pieces_decided' ? `Some of this fig's pieces are already decided (${r.problem.decided} of ${r.problem.total} pieces). Reopen them first, then undo.`
    : r.status === 0 ? 'Parting out and holding need the server. Try again when you are back online.'
    : r.status === 401 ? 'You are signed out. Sign in again, then try again.' : FIG_PROBLEM[r.problem?.code] ?? `That didn't work. ${reason(r)}`);
  async function figRoute(c, name, run, focusOf) {
    if (figBusy) return;
    const act = stick(name, c.id);
    if (!log.status().online) { figNotes[c.id] = figSay({status: 0}); render(); return; }
    figBusy = c.id; delete figNotes[c.id]; render();
    const r = await act.run(run, landed(name, c.id));
    figBusy = null;
    if (r.already || r.ok) { sticks.delete(`${name}:${c.id}`); holdOpen.delete(c.id); }
    if (!r.ok) { figNotes[c.id] = figSay(r); render(); return; }
    await store.refresh();
    log.sync();
    const focus = focusOf?.(r);
    if (focus) { openId = focus; render(); focusCard(focus); }
  }
  /** Keep resends its one waiting event only while that is the card's latest. A refusal after a timeout counts only if the fresh card is kept. */
  async function planKeep(act, c) {
    const id = act.key(); const {rejected} = log.status();
    if (log.status().error === SLOW_CONNECTION) act.markTimeout();
    const refusedAfterTimeout = act.timedOut() && rejected.some(e => e.client_event_id === id);
    return keepPlan({id, cardId: c.id, used: act.used(), waiting: log.waitingEvents(), rejected, timedOut: act.timedOut(),
      landed: refusedAfterTimeout && await landed('keep', c.id)()});
  }
  async function keepFig(c) {
    let plan = await planKeep(stick('keep', c.id), c);
    if (plan === 'new') { sticks.delete(`keep:${c.id}`); plan = 'send'; }
    const act = stick('keep', c.id);
    if (plan === 'send') {
      act.markUsed();
      const wasNext = c.id === nextId; openId = null;
      await log.append('card.decided', {card_id: c.id, state: 'approved'}, act.key());
      if (wasNext && nextId) focusCard(nextId);
      return;
    }
    if (plan === 'retry') { await log.retryNow(); plan = await planKeep(act, c); }
    if (plan === 'done') { await log.forget(act.key()); sticks.delete(`keep:${c.id}`); await store.refresh(); }
  }

  const ready = () => log && dock && store && queue;
  log = await openBatchLog(id, {user: w.me.user, onChange: () => { if (!ready()) return; queue.pump(); store.seen(log.lastSeq()); render(); }});
  store = createCardStore(id, {onChange: () => ready() && render()});
  queue = createIdentifyQueue(id, {isSent: e => log.isSent(e), isOnline: () => log.status().online, onChange: () => ready() && render(), onCard: () => store.refresh(), colorGuess: guessFromBlob});
  dock = createDock({log, onLabel: openDrawer, onPhoto: p => queue.add(p), blocked: () => (!log.state().current_drawer ? 'Scan the drawer label first. Every photo goes into that drawer.'
    : !log.status().online ? 'Offline: taking photos is paused. Everything already done is kept on this device.'
    : loadPrefs().captureMode === 'oneAtATime' && (queue.open() || cards.some(c => !isDecided(c))) ? 'One at a time: decide this photo\'s cards before the next photo (change this in Your settings).' : null)});
  await store.seen(log.lastSeq());
  put(dockSlot, dock.el);
  addEventListener('online', () => log.setOnline(true));
  addEventListener('offline', () => log.setOnline(false));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') log.sync(); });
  addEventListener('pagehide', () => { dock.stop(); log.close(); });
  render();
  if (!form.hidden) input.focus();
}
