// The ONLY module that touches IndexedDB (v1 failure #10; web/tests/unit/structure.test.js). The server is the home of every
// batch. IndexedDB holds only this device's outbox: events not yet acknowledged by the server, never images.
// What the screen shows is always reduce(server events + outbox), so a reload or a second device shows the same batch.
// Shared devices (A&S, slice 3): every outbox row carries the id of the user who made it. Only that user's rows are listed or
// sent, the signed-in user is checked before every send, and other users' rows are held in `quarantine`, never deleted,
// until their owner signs in on this device again.
import {listEvents, appendEvents, getMe, isSignedOut, reason} from './api.js';
import {reduce, DRAWER_KEY_VERSION} from './shared/reducer.js';

// The server stores drawer events as sent and adds the `drawer_key` marker (api.ts DRAWER_EVENTS). An event it took but the
// next pull hasn't brought back yet gets the same marker here, so the first typed spelling survives a sync (L-63, L-64).
const DRAWER_EVENTS = new Set(['drawer.opened', 'photo.taken', 'card.added']);
const asStored = ev => (DRAWER_EVENTS.has(ev.type) ? {...ev, payload: {...ev.payload, drawer_key: DRAWER_KEY_VERSION}} : ev);

const DB = 'pts-scanner';
const POLL_MS = 5000;
const BACKOFF_S = [2, 4, 8, 15, 30, 60];
const SEND_MAX = 200;

const req = r => new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
const done = tx => new Promise((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onerror = tx.onabort = () => reject(tx.error); });

/** IndexedDB: `outbox` (one row per unsent or refused event), `quarantine` (other users' rows) and `meta` (this device's id). */
export async function idbOutbox(idb = globalThis.indexedDB) {
  const open = idb.open(DB, 2);
  open.onupgradeneeded = e => {
    const db = open.result;
    if (e.oldVersion < 1) {
      db.createObjectStore('outbox', {keyPath: 'client_event_id'}).createIndex('batch_id', 'batch_id');
      db.createObjectStore('meta');
    }
    if (e.oldVersion < 2) {
      const held = db.createObjectStore('quarantine', {keyPath: 'client_event_id'});
      held.createIndex('user_id', 'user_id');
      // Rows from before user tagging have no known owner, so they are held rather than sent under whoever is signed in.
      open.transaction.objectStore('outbox').openCursor().onsuccess = ev => {
        const c = ev.target.result; if (!c) return;
        if (!c.value.user_id) { held.put({...c.value, user_id: '', held_at: new Date().toISOString()}); c.delete(); }
        c.continue();
      };
    }
  };
  const db = await req(open);
  const store = (name, mode) => db.transaction(name, mode).objectStore(name);
  return {
    list: async (batchId, userId) => (await req(store('outbox', 'readonly').index('batch_id').getAll(batchId))).filter(r => r.user_id === userId),
    put: ev => req(store('outbox', 'readwrite').put(ev)),
    remove: ids => Promise.all(ids.map(id => req(store('outbox', 'readwrite').delete(id)))),
    /** Moves every other user's rows into quarantine and brings this user's held rows back. Returns how many rows stay held. */
    async quarantineOthers(userId) {
      const tx = db.transaction(['outbox', 'quarantine'], 'readwrite');
      const out = tx.objectStore('outbox'); const held = tx.objectStore('quarantine');
      const [rows, back] = await Promise.all([req(out.getAll()), req(held.index('user_id').getAll(userId))]);
      const at = new Date().toISOString();
      for (const r of rows) if (r.user_id !== userId) { held.put({...r, held_at: at}); out.delete(r.client_event_id); }
      for (const {held_at, ...r} of back) { out.put(r); held.delete(r.client_event_id); }
      const count = req(held.count());
      await done(tx);
      return count;
    },
    async deviceId() {
      const have = await req(store('meta', 'readonly').get('device_id'));
      if (have) return have;
      const id = `dev-${crypto.randomUUID().slice(0, 12)}`;
      await req(store('meta', 'readwrite').put(id, 'device_id'));
      return id;
    },
    close: () => db.close(),
  };
}

/** Used when IndexedDB won't open (storage blocked or full): nothing survives a reload, and every change says so. */
export function memoryOutbox() {
  return {list: async () => [], put: () => Promise.reject(new Error('no storage on this device')), remove: async () => {},
    quarantineOthers: async () => 0, deviceId: async () => `dev-${crypto.randomUUID().slice(0, 12)}`, close() {}};
}
const quietly = p => p.catch(() => false);

/**
 * Opens one batch's log for the signed-in user ({id, name} from /me). onChange() runs after every change to the batch or sync state.
 * deps are for tests: {outbox, api: {listEvents, appendEvents, getMe}, now, setTimer, clearTimer, isOnline}.
 */
export async function openBatchLog(batchId, {user, onChange = () => {}, outbox, api = {listEvents, appendEvents, getMe}, now = () => new Date(),
  setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = t => clearTimeout(t), isOnline = () => globalThis.navigator?.onLine !== false} = {}) {
  if (!user?.id) throw new Error('openBatchLog needs the signed-in user');
  const box = outbox ?? await idbOutbox().catch(() => memoryOutbox());
  const device = await box.deviceId();
  const held = await box.quarantineOthers(user.id);
  const rows = ((await box.list(batchId, user.id)) || []).sort((a, b) => a.n - b.n);
  let waiting = rows.filter(r => !r.rejected);
  let refused = rows.filter(r => r.rejected);
  let counter = rows.length ? rows[rows.length - 1].n + 1 : 0;
  const server = []; const seqs = new Set();
  // Events the server took (with their seq) but the next pull hasn't brought back yet; without them the screen would
  // briefly lose a change it already showed.
  let taken = [];
  // Waiting changes the device couldn't save: only this page holds them, so the sync line must not say "kept on this device".
  const unsaved = new Set();
  const known = () => taken.length ? [...server, ...taken].sort((a, b) => a.seq - b.seq) : server;
  const st = {loaded: false, gone: false, signedOut: false, otherUser: null, online: isOnline(), sending: false, error: null, lastSyncAt: null, held};
  let lastSeq = 0; let retryTimer = null; let pollTimer = null; let attempt = 0; let again = false; let cached = null; let closed = false; let running = null;
  const changed = () => { cached = null; onChange(); };

  function addServer(events) {
    for (const e of events) if (!seqs.has(e.seq)) { seqs.add(e.seq); server.push(e); if (e.seq > lastSeq) lastSeq = e.seq; }
    server.sort((a, b) => a.seq - b.seq);
    taken = taken.filter(e => !seqs.has(e.seq));
  }
  let sawTimeout = false;
  // A refused call is signed out when the shared isSignedOut check says so (401, or 403 with /me refused too, C1); this
  // log then keeps the outbox and says "Signed out", never "gone". Any other 403, and a 404, is gone (no access to this batch).
  async function failed(r, me = api.getMe) {
    st.sending = false;
    if (r.problem?.kind === 'timeout') { st.error = reason(r); sawTimeout = true; }
    else if (r.status === 0) { st.online = false; st.error = null; }
    else if ((r.status === 401 || r.status === 403) && await isSignedOut(r, me)) st.signedOut = true;
    else if (r.status === 403 || r.status === 404) { st.gone = true; return; }
    else st.error = reason(r);
    const wait = BACKOFF_S[Math.min(attempt++, BACKOFF_S.length - 1)];
    if (retryTimer) clearTimer(retryTimer);
    retryTimer = setTimer(() => { retryTimer = null; sync(); }, wait * 1000);
  }

  async function pull() {
    for (let next; ;) {
      const r = await api.listEvents(batchId, {afterSeq: lastSeq, next});
      if (!r.ok) { if (r.status === 404) st.gone = true; else await failed(r); return false; }
      addServer(r.data.results);
      next = r.data.page.links.next;
      if (!next) break;
    }
    st.loaded = true;
    return true;
  }
  /** Nothing is sent unless the session still belongs to the user who made these rows. */
  async function sameUser() {
    const r = await api.getMe();
    if (!r.ok) { await failed(r, async () => r); return false; } // /me itself refused: signed out (C1)
    if (r.data.user.id !== user.id) { st.otherUser = r.data.user.name; st.sending = false; return false; }
    st.otherUser = null;
    return true;
  }
  async function send() {
    if (waiting.length && !isOnline()) { st.online = false; st.sending = false; return false; }
    if (waiting.length && !(await sameUser())) return false;
    while (waiting.length) {
      if (!isOnline()) { st.online = false; return false; }
      st.sending = true; changed();
      const chunk = waiting.slice(0, SEND_MAX);
      const r = await api.appendEvents(batchId, chunk.map(({client_event_id, type, payload, device_id}) => ({client_event_id, type, payload, device_id})));
      if (!r.ok) { await failed(r); return false; }
      const acked = new Set(r.data.acks.map(a => a.client_event_id));
      const seqOf = new Map(r.data.acks.map(a => [a.client_event_id, a.seq]));
      for (const ev of chunk) if (seqOf.has(ev.client_event_id) && !seqs.has(seqOf.get(ev.client_event_id))) taken.push(asStored({...ev, seq: seqOf.get(ev.client_event_id)}));
      const no = new Map(r.data.rejected.map(x => [x.client_event_id, x.reason]));
      const at = now().toISOString();
      for (const ev of chunk) if (no.has(ev.client_event_id)) { const row = {...ev, rejected: {reason: no.get(ev.client_event_id), at}}; refused.push(row); await quietly(box.put(row)); }
      waiting = waiting.filter(e => !acked.has(e.client_event_id) && !no.has(e.client_event_id));
      for (const id of [...acked, ...no.keys()]) unsaved.delete(id);
      await quietly(box.remove([...acked]));
      if (!acked.size && !no.size) { await failed({status: 500, problem: {kind: 'http', field: null, detail: 'The server did not take the changes', fields: {}}}); return false; }
    }
    st.sending = false;
    return true;
  }
  /** Sends the outbox, then pulls anything new (this device's own events come back with their seq). */
  // A sync asked for while one runs (Finish tapped during a poll, or the device comes back online mid-send) waits for
  // that sync and for the follow-up that sends what arrived during it. Returning at once let Finish see a stale
  // outbox and stop, so the finished panel never appeared. A pass that timed out does not start that follow-up:
  // another pass would wait out the same dead server again.
  function sync() {
    if (closed) return Promise.resolve();
    again = true;
    if (!running) running = drain();
    return running;
  }
  async function drain() {
    let skipFollowUp = false;
    try {
      while (again && !closed && !skipFollowUp) {
        again = false;
        sawTimeout = false;
        try {
          const sent = await send();
          // A timed-out send already waited out the deadline. Pulling, or a follow-up pass, would do it again.
          const pulled = !sawTimeout && !st.gone && !st.otherUser && await pull();
          if (sent && pulled) { attempt = 0; Object.assign(st, {error: null, online: true, signedOut: false}); if (!waiting.length) st.lastSyncAt = now().toISOString(); }
          else if (sawTimeout) skipFollowUp = true;
        } finally { changed(); }
      }
    } finally {
      running = null;
      if (again && !closed && !skipFollowUp) return sync();
    }
  }
  function poll() {
    if (closed) return;
    pollTimer = setTimer(async () => { if (!retryTimer) await sync(); poll(); }, POLL_MS);
  }

  const log = {
    batchId, deviceId: device,
    state() { if (!cached) cached = reduce([...known(), ...waiting]); return cached; },
    status: () => ({...st, pending: waiting.length, unsaved: unsaved.size, rejected: refused.map(r => ({client_event_id: r.client_event_id, reason: r.rejected.reason, event: r}))}),
    /** This device's events not yet taken by the server, oldest first (card screens lay them over the server's cards). */
    waitingEvents: () => waiting.slice(),
    /** True once the server has taken this event (a photo's crops are only sent after its photo.taken is). */
    isSent: id => !waiting.some(e => e.client_event_id === id) && !refused.some(e => e.client_event_id === id),
    lastSeq: () => lastSeq,
    /** Server events after seq (cards fetched at seq don't show them yet). */
    eventsAfter: seq => known().filter(e => e.seq > seq),
    /** Records one event on this device at once (it survives a reload), then sends it. */
    async append(type, payload, client_event_id) {
      const have = client_event_id && waiting.find(e => e.client_event_id === client_event_id);
      if (have) { sync(); return have; }
      const ev = {client_event_id: client_event_id || `ce-${crypto.randomUUID()}`, batch_id: batchId, user_id: user.id, device_id: device, type, payload, at: now().toISOString(), n: counter++};
      waiting.push(ev); changed();
      try { await box.put(ev); } catch { unsaved.add(ev.client_event_id); changed(); }
      sync();
      return ev;
    },
    sync,
    retryNow() { attempt = 0; if (retryTimer) { clearTimer(retryTimer); retryTimer = null; } st.error = null; changed(); return sync(); },
    setOnline(on) { st.online = on; changed(); return on ? log.retryNow() : undefined; },
    /** Refused changes stay on the device until the sorter has seen them and taps OK. */
    async dismissRejected() { const ids = refused.map(r => r.client_event_id); refused = []; await quietly(box.remove(ids)); changed(); },
    /** Drops one event the server already applied, so a retry after a timeout is not shown as refused. */
    async forget(id) {
      waiting = waiting.filter(e => e.client_event_id !== id);
      refused = refused.filter(e => e.client_event_id !== id);
      unsaved.delete(id);
      await quietly(box.remove([id]));
      changed();
    },
    close() { closed = true; if (retryTimer) clearTimer(retryTimer); if (pollTimer) clearTimer(pollTimer); box.close?.(); },
  };
  await sync();
  poll();
  return log;
}

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
/** The sync line. It can never say "synced" while anything is waiting (v1 failure #11). */
export function syncText(s, fmt = t => new Date(t).toLocaleTimeString('en-US', {hour: 'numeric', minute: '2-digit', timeZone: 'America/Chicago'})) {
  const waiting = s.pending ? `${plural(s.pending, 'change')} waiting` : '';
  if (s.unsaved) {
    const why = s.otherUser ? `signed in as ${s.otherUser} now` : s.signedOut ? 'signed out' : !s.online ? 'offline' : s.error ? `not sent: ${s.error}` : 'sending';
    return {tone: 'bad', text: `Couldn't save on this device · ${plural(s.unsaved, 'change')} lost if this page closes · ${why}`,
      ...(s.error && !s.signedOut && !s.otherUser ? {retry: true} : {}), ...(s.signedOut || s.otherUser ? {signIn: true} : {})};
  }
  if (s.otherUser) return {tone: 'warn', text: `Signed in as ${s.otherUser} now · ${waiting ? `${waiting}, kept on this device for the sorter who made them` : 'nothing waiting'}`, signIn: true};
  if (s.signedOut) return {tone: 'warn', text: waiting ? `Signed out · ${waiting}, kept on this device` : 'Signed out', signIn: true};
  if (!s.online) return {tone: 'warn', text: waiting ? `Offline · ${waiting}, kept on this device` : 'Offline · nothing waiting'};
  if (s.error) return {tone: 'bad', text: `Not sent: ${s.error}${waiting ? ` · ${waiting}` : ''}`, retry: true};
  if (s.pending) return {tone: 'info', text: `${waiting} · sending`};
  if (s.lastSyncAt) return {tone: 'ok', text: `All changes synced · ${fmt(s.lastSyncAt)}`};
  return {tone: 'info', text: 'Connecting…'};
}
