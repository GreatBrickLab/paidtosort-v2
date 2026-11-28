// The ONLY module that touches IndexedDB (v1 failure #10; web/tests/unit/structure.test.js). The server is the home of every
// batch. IndexedDB holds only this device's outbox: events not yet acknowledged by the server, never images.
// What the screen shows is always reduce(server events + outbox), so a reload or a second device shows the same batch.
import {listEvents, appendEvents, reason} from './api.js';
import {reduce} from './shared/reducer.js';

const DB = 'pts-scanner';
const POLL_MS = 5000;
const BACKOFF_S = [2, 4, 8, 15, 30, 60];
const SEND_MAX = 200;

const req = r => new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });

/** IndexedDB outbox: store `outbox` (one row per unsent event) and `meta` (this device's id). */
export async function idbOutbox(idb = globalThis.indexedDB) {
  const open = idb.open(DB, 1);
  open.onupgradeneeded = () => {
    const out = open.result.createObjectStore('outbox', {keyPath: 'client_event_id'});
    out.createIndex('batch_id', 'batch_id');
    open.result.createObjectStore('meta');
  };
  const db = await req(open);
  const store = (name, mode) => db.transaction(name, mode).objectStore(name);
  return {
    list: batchId => req(store('outbox', 'readonly').index('batch_id').getAll(batchId)),
    put: ev => req(store('outbox', 'readwrite').put(ev)),
    remove: ids => Promise.all(ids.map(id => req(store('outbox', 'readwrite').delete(id)))),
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

/**
 * Opens one batch's log. onChange() runs after every change to the batch or to the sync state.
 * deps are for tests: {outbox, api: {listEvents, appendEvents}, now, setTimer, clearTimer, isOnline}.
 */
export async function openBatchLog(batchId, {onChange = () => {}, outbox, api = {listEvents, appendEvents}, now = () => new Date(),
  setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = t => clearTimeout(t), isOnline = () => globalThis.navigator?.onLine !== false} = {}) {
  const box = outbox ?? await idbOutbox();
  const device = await box.deviceId();
  let waiting = ((await box.list(batchId)) || []).sort((a, b) => a.n - b.n);
  let counter = waiting.length ? waiting[waiting.length - 1].n + 1 : 0;
  const server = []; const seqs = new Set();
  const st = {loaded: false, gone: false, signedOut: false, online: isOnline(), sending: false, error: null, lastSyncAt: null, rejected: []};
  let lastSeq = 0; let retryTimer = null; let pollTimer = null; let attempt = 0; let busy = false; let cached = null; let closed = false;
  const changed = () => { cached = null; onChange(); };

  function addServer(events) {
    for (const e of events) if (!seqs.has(e.seq)) { seqs.add(e.seq); server.push(e); if (e.seq > lastSeq) lastSeq = e.seq; }
    server.sort((a, b) => a.seq - b.seq);
  }
  function failed(r) {
    st.sending = false;
    if (r.status === 0) { st.online = false; st.error = null; }
    else if (r.status === 401) st.signedOut = true;
    else if (r.status === 403 || r.status === 404) { st.gone = true; return; }
    else st.error = reason(r);
    const wait = BACKOFF_S[Math.min(attempt++, BACKOFF_S.length - 1)];
    if (retryTimer) clearTimer(retryTimer);
    retryTimer = setTimer(() => { retryTimer = null; sync(); }, wait * 1000);
  }

  async function pull() {
    for (let cursor; ;) {
      const r = await api.listEvents(batchId, {afterSeq: lastSeq, cursor});
      if (!r.ok) { if (r.status === 404 || r.status === 403) st.gone = true; else failed(r); return false; }
      addServer(r.data.data);
      if (!r.data.has_more) break;
      cursor = r.data.next_cursor;
    }
    st.loaded = true; st.online = true; st.signedOut = false;
    return true;
  }
  async function send() {
    while (waiting.length) {
      if (!isOnline()) { st.online = false; return false; }
      st.sending = true; changed();
      const chunk = waiting.slice(0, SEND_MAX);
      const r = await api.appendEvents(batchId, chunk.map(({client_event_id, type, payload, device_id}) => ({client_event_id, type, payload, device_id})));
      if (!r.ok) { failed(r); return false; }
      const done = new Set([...r.data.acks, ...r.data.rejected].map(a => a.client_event_id));
      for (const x of r.data.rejected) st.rejected.push({...x, event: chunk.find(e => e.client_event_id === x.client_event_id)});
      waiting = waiting.filter(e => !done.has(e.client_event_id));
      await box.remove([...done]);
      if (!done.size) { failed({status: 500, problem: {title: 'The server did not take the changes'}}); return false; }
    }
    st.sending = false;
    return true;
  }
  /** Sends the outbox, then pulls anything new (this device's own events come back with their seq). */
  async function sync() {
    if (busy || closed) return; busy = true;
    try {
      const sent = await send();
      const pulled = !st.gone && await pull();
      if (sent && pulled) { attempt = 0; st.error = null; st.online = true; if (!waiting.length) st.lastSyncAt = now().toISOString(); }
    } finally { busy = false; changed(); }
  }
  function poll() {
    if (closed) return;
    pollTimer = setTimer(async () => { if (!retryTimer) await sync(); poll(); }, POLL_MS);
  }

  const log = {
    batchId, deviceId: device,
    state() { if (!cached) cached = reduce([...server, ...waiting]); return cached; },
    status: () => ({...st, pending: waiting.length}),
    /** Records one event on this device at once (it survives a reload), then sends it. */
    async append(type, payload) {
      const ev = {client_event_id: `ce-${crypto.randomUUID()}`, batch_id: batchId, device_id: device, type, payload, at: now().toISOString(), n: counter++};
      waiting.push(ev); await box.put(ev); changed();
      sync();
      return ev;
    },
    sync,
    retryNow() { attempt = 0; if (retryTimer) { clearTimer(retryTimer); retryTimer = null; } st.error = null; changed(); return sync(); },
    setOnline(on) { st.online = on; changed(); if (on) log.retryNow(); },
    dismissRejected() { st.rejected = []; changed(); },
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
  if (s.signedOut) return {tone: 'warn', text: waiting ? `Signed out · ${waiting}, kept on this device` : 'Signed out', signIn: true};
  if (!s.online) return {tone: 'warn', text: waiting ? `Offline · ${waiting}, kept on this device` : 'Offline · nothing waiting'};
  if (s.error) return {tone: 'bad', text: `Not sent: ${s.error}${waiting ? ` · ${waiting}` : ''}`, retry: true};
  if (s.pending) return {tone: 'info', text: `${waiting} · sending`};
  if (s.lastSyncAt) return {tone: 'ok', text: `All changes synced · ${fmt(s.lastSyncAt)}`};
  return {tone: 'info', text: 'Connecting…'};
}
