// Shared fakes for the batch-log unit tests: an in-memory outbox and a fake API server.
import {openBatchLog} from '../../../../../public/scanner/js/batch-log.js';

export function memOutbox(rows = new Map(), held = new Map()) {
  return {rows, held, list: async (id, user) => [...rows.values()].filter(r => r.batch_id === id && r.user_id === user), put: async e => { rows.set(e.client_event_id, e); },
    remove: async ids => ids.forEach(i => rows.delete(i)), deviceId: async () => 'dev-test', close() {},
    async quarantineOthers(user) {
      for (const r of [...rows.values()]) if (r.user_id !== user) { held.set(r.client_event_id, {...r, held_at: 'now'}); rows.delete(r.client_event_id); }
      for (const r of [...held.values()]) if (r.user_id === user) { const {held_at, ...back} = r; rows.set(r.client_event_id, back); held.delete(r.client_event_id); }
      return held.size;
    }};
}
export const SAM = {id: 'usr_sam_test', name: 'Sam'}; export const PAT = {id: 'usr_pat_test', name: 'Pat'};
export function fakeServer() {
  const events = []; const s = {events, down: 0, offline: false, refuse: null, posts: 0, me: SAM, meFail: 0, meCalls: 0, sent: []};
  s.api = {
    async getMe() {
      s.meCalls++;
      if (s.offline) return {ok: false, status: 0, problem: {kind: 'offline', field: null, detail: 'No connection to the server.', fields: {}}};
      if (s.meFail) return {ok: false, status: s.meFail, problem: {kind: 'http', field: null, detail: s.meFail === 403 ? 'Authentication credentials were not provided.' : 'The scanner is busy', fields: {}}, retryAfterS: null};
      return {ok: true, status: 200, data: {user: s.me}};
    },
    async listEvents(_id, {afterSeq}) {
      if (s.offline) return {ok: false, status: 0, problem: {kind: 'offline', field: null, detail: 'No connection to the server.', fields: {}}};
      // api.listEvents hands back the public page envelope with the events already in the stored form (event-wire.js).
      const results = events.filter(e => e.seq > afterSeq);
      return {ok: true, status: 200, data: {page: {count: results.length, number: 1, size: 100, links: {next: null, previous: null}}, lastSeq: events.length, results}};
    },
    async appendEvents(_id, list) {
      s.posts++; s.sent.push(...list.map(e => e.client_event_id));
      if (s.offline) return {ok: false, status: 0, problem: {kind: 'offline', field: null, detail: 'No connection to the server.', fields: {}}};
      if (s.down) return {ok: false, status: s.down, problem: {kind: 'http', field: null, detail: 'The scanner is busy', fields: {}}, retryAfterS: null};
      const acks = []; const rejected = [];
      for (const e of list) {
        if (s.refuse) { rejected.push({client_event_id: e.client_event_id, reason: s.refuse}); continue; }
        const have = events.find(x => x.cid === e.client_event_id);
        if (have) { acks.push({client_event_id: e.client_event_id, seq: have.seq, replayed: true}); continue; }
        const row = {seq: events.length + 1, type: e.type, payload: {...e.payload, code: String(e.payload.code).toUpperCase()}, user_id: 'usr_sam_test', device_id: e.device_id, at: '2026-11-28T12:00:00.000Z', cid: e.client_event_id};
        events.push(row); acks.push({client_event_id: e.client_event_id, seq: row.seq, replayed: false});
      }
      return {ok: true, status: 200, data: {acks, rejected, last_seq: events.length}};
    },
  };
  return s;
}
export const timers = () => { const q = []; return {setTimer: (fn, ms) => { q.push({fn, ms}); return q.length; }, clearTimer: () => {}, q}; };
export const open = (srv, outbox, extra = {}) => openBatchLog('bat_test', {user: SAM, outbox, api: srv.api, ...timers(), ...extra});
export const tick = () => new Promise(r => setTimeout(r, 0));

