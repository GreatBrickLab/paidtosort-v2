// batch-log.js with a fake outbox and a fake API: the outbox survives a reload, nothing is lost on errors,
// and the sync line never says "synced" while anything is waiting (v1 failures #1, #10, #11).
import {describe, it, expect} from 'vitest';
import {openBatchLog, syncText} from '../../../../../public/scanner/js/batch-log.js';

function memOutbox(rows = new Map(), held = new Map()) {
  return {rows, held, list: async (id, user) => [...rows.values()].filter(r => r.batch_id === id && r.user_id === user), put: async e => { rows.set(e.client_event_id, e); },
    remove: async ids => ids.forEach(i => rows.delete(i)), deviceId: async () => 'dev-test', close() {},
    async quarantineOthers(user) {
      for (const r of [...rows.values()]) if (r.user_id !== user) { held.set(r.client_event_id, {...r, held_at: 'now'}); rows.delete(r.client_event_id); }
      for (const r of [...held.values()]) if (r.user_id === user) { const {held_at, ...back} = r; rows.set(r.client_event_id, back); held.delete(r.client_event_id); }
      return held.size;
    }};
}
const SAM = {id: 'usr_sam_test', name: 'Sam'}; const PAT = {id: 'usr_pat_test', name: 'Pat'};
function fakeServer() {
  const events = []; const s = {events, down: 0, offline: false, refuse: null, posts: 0, me: SAM, meFail: 0, meCalls: 0, sent: []};
  s.api = {
    async getMe() {
      s.meCalls++;
      if (s.offline) return {ok: false, status: 0, problem: {code: 'offline'}};
      if (s.meFail) return {ok: false, status: s.meFail, problem: {code: s.meFail === 401 ? 'unauthenticated' : 'unavailable', title: 'The scanner is busy'}};
      return {ok: true, status: 200, data: {user: s.me}};
    },
    async listEvents(_id, {afterSeq}) {
      if (s.offline) return {ok: false, status: 0, problem: {code: 'offline'}};
      return {ok: true, status: 200, data: {data: events.filter(e => e.seq > afterSeq), has_more: false, next_cursor: null}};
    },
    async appendEvents(_id, list) {
      s.posts++; s.sent.push(...list.map(e => e.client_event_id));
      if (s.offline) return {ok: false, status: 0, problem: {code: 'offline'}};
      if (s.down) return {ok: false, status: s.down, problem: {code: 'unavailable', title: 'The scanner is busy'}};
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
const timers = () => { const q = []; return {setTimer: (fn, ms) => { q.push({fn, ms}); return q.length; }, clearTimer: () => {}, q}; };
const open = (srv, outbox, extra = {}) => openBatchLog('bat_test', {user: SAM, outbox, api: srv.api, ...timers(), ...extra});
const tick = () => new Promise(r => setTimeout(r, 0));

describe('batch-log', () => {
  it('a drawer label is sent, acknowledged and shows as synced', async () => {
    const srv = fakeServer(); const log = await open(srv, memOutbox());
    await log.append('drawer.opened', {code: '3d'}); await tick();
    expect(log.state().drawers.map(d => d.code)).toEqual(['3D']);
    expect(log.status().pending).toBe(0);
    expect(syncText(log.status()).text).toMatch(/^All changes synced/);
    expect(srv.events).toHaveLength(1);
  });
  it('retryNow waits out a sync already running, then the follow-up that sends a change made during it', async () => {
    const srv = fakeServer(); const log = await open(srv, memOutbox());
    const pull = srv.api.listEvents; let gate = null; let block = true;
    srv.api.listEvents = async (...a) => { if (block) { block = false; await new Promise(r => { gate = r; }); } return pull(...a); };
    const first = log.append('drawer.opened', {code: 'a1'});
    await tick(); await tick();
    expect(log.status().pending).toBe(0);
    const second = log.append('drawer.opened', {code: 'b2'});
    const waited = log.retryNow();
    let settled = false; waited.then(() => { settled = true; });
    await tick();
    expect(settled).toBe(false);
    expect(srv.events.map(e => e.payload.code)).toEqual(['A1']);
    gate();
    await waited; await first; await second; await tick();
    expect(settled).toBe(true);
    expect(log.status().pending).toBe(0);
    expect(srv.events.map(e => e.payload.code)).toEqual(['A1', 'B2']);
  });
  it('a change the server took stays on screen until the next pull brings it back (no flicker back to the old drawer)', async () => {
    const srv = fakeServer(); const log = await open(srv, memOutbox());
    const pull = srv.api.listEvents; let gate = null; let views = [];
    srv.api.listEvents = async (...a) => { views.push(log.state().current_drawer); await new Promise(r => { gate = r; }); return pull(...a); };
    log.append('drawer.opened', {code: '3d'}); await tick(); await tick();
    expect(log.status().pending).toBe(0);
    expect(log.state().current_drawer).toBe('3D'); expect(views).toEqual(['3D']);
    gate(); await tick(); await tick();
    expect(log.state().drawers.map(d => d.code)).toEqual(['3D']); expect(log.eventsAfter(0)).toHaveLength(1);
  });
  it('a new change shows at once, even while the device is still saving it (a fast second scan sees it; the line never says synced)', async () => {
    const srv = fakeServer(); const box = memOutbox(); const put = box.put; let release = null;
    const log = await open(srv, box);
    expect(log.state().current_drawer).toBe(null);
    box.put = e => new Promise(r => { release = () => r(put(e)); });
    const pending = log.append('drawer.opened', {code: 'a-14'});
    expect(log.state().current_drawer).toBe('A-14');
    expect(syncText(log.status()).text).toBe('1 change waiting · sending');
    release(); await pending; await tick();
    expect(log.state().current_drawer).toBe('A-14');
  });
  it('while the server is down the change waits on the device, survives a reload, then syncs once', async () => {
    const srv = fakeServer(); srv.down = 503; const box = memOutbox();
    const log = await open(srv, box);
    await log.append('drawer.opened', {code: 'a1'}); await tick();
    expect(log.state().drawers.map(d => d.code)).toEqual(['A1']);
    expect(syncText(log.status())).toMatchObject({tone: 'bad', retry: true});
    expect(syncText(log.status()).text).toContain('1 change waiting');
    expect(syncText(log.status()).text).not.toMatch(/synced/i);
    log.close();
    const again = await open(srv, box);
    expect(again.state().drawers.map(d => d.code)).toEqual(['A1']);
    expect(again.status().pending).toBe(1);
    srv.down = 0; await again.retryNow();
    expect(again.status().pending).toBe(0); expect(srv.events).toHaveLength(1); expect(box.rows.size).toBe(0);
  });
  it('offline: "N changes waiting, kept on this device", then synced when back online', async () => {
    const srv = fakeServer(); let online = true;
    const log = await open(srv, memOutbox(), {isOnline: () => online});
    online = false; srv.offline = true;
    await log.append('drawer.opened', {code: 'b2'}); await log.append('drawer.opened', {code: 'b3'}); await tick();
    expect(syncText(log.status()).text).toBe('Offline · 2 changes waiting, kept on this device');
    online = true; srv.offline = false; await log.setOnline(true);
    expect(syncText(log.status()).text).toMatch(/^All changes synced/);
    expect(srv.events.map(e => e.payload.code)).toEqual(['B2', 'B3']);
  });
  it('a lost reply is safe: the resend is acknowledged as a replay, not stored twice', async () => {
    const srv = fakeServer(); const box = memOutbox();
    const log = await open(srv, box);
    const real = srv.api.appendEvents; let lose = true;
    srv.api.appendEvents = async (...a) => { const r = await real(...a); if (lose) { lose = false; return {ok: false, status: 0, problem: {code: 'offline'}}; } return r; };
    await log.append('drawer.opened', {code: 'c1'}); await tick();
    expect(log.status().pending).toBe(1);
    await log.retryNow();
    expect(log.status().pending).toBe(0); expect(srv.events).toHaveLength(1);
    expect(log.state().drawers).toHaveLength(1);
  });
  it('a refused change is kept on the device, survives a reload, and is removed only when the sorter taps OK', async () => {
    const srv = fakeServer(); srv.refuse = 'batch_finished'; const box = memOutbox();
    const log = await open(srv, box);
    await log.append('drawer.opened', {code: 'd1'}); await tick();
    expect(log.status().pending).toBe(0);
    expect(log.status().rejected).toMatchObject([{reason: 'batch_finished', event: {type: 'drawer.opened'}}]);
    expect(log.state().drawers).toEqual([]);
    log.close(); srv.refuse = null; const posts = srv.posts;
    const again = await open(srv, box);
    expect(again.status().rejected).toMatchObject([{reason: 'batch_finished'}]);
    expect(srv.posts).toBe(posts);
    await again.dismissRejected();
    expect(again.status().rejected).toEqual([]); expect(box.rows.size).toBe(0);
  });
  it("a second device sees the first device's drawers", async () => {
    const srv = fakeServer();
    const one = await open(srv, memOutbox()); await one.append('drawer.opened', {code: 'e1'}); await one.append('drawer.opened', {code: 'e2'}); await tick();
    const two = await open(srv, memOutbox());
    expect(two.state().drawers.map(d => d.code)).toEqual(['E1', 'E2']); expect(two.state().current_drawer).toBe('E2');
  });
  it('signed out and gone are reported, never shown as synced', async () => {
    const srv = fakeServer(); const log = await open(srv, memOutbox());
    srv.api.appendEvents = async () => ({ok: false, status: 401, problem: {code: 'unauthenticated'}});
    await log.append('drawer.opened', {code: 'f1'}); await tick();
    expect(syncText(log.status())).toMatchObject({tone: 'warn', signIn: true, text: 'Signed out · 1 change waiting, kept on this device'});
    srv.api.listEvents = async () => ({ok: false, status: 404, problem: {code: 'not_found'}});
    srv.api.appendEvents = async () => ({ok: false, status: 404, problem: {code: 'not_found'}});
    await log.retryNow(); expect(log.status().gone).toBe(true);
  });
});

describe('back online while a send is still in flight (T11 flake, slice 4d)', () => {
  it('the retry is not lost: it runs as soon as the failing send ends, without waiting for the backoff timer', async () => {
    const srv = fakeServer(); let online = true; const t = timers();
    const log = await open(srv, memOutbox(), {isOnline: () => online, ...t});
    const real = srv.api.appendEvents; let release = null;
    srv.api.appendEvents = async () => { await new Promise(r => { release = r; }); return {ok: false, status: 0, problem: {code: 'offline'}}; };
    log.append('drawer.opened', {code: 'c1'}); await tick(); await tick();
    expect(release).toBeTypeOf('function');
    srv.api.appendEvents = real;
    const back = log.setOnline(true);
    release(); await back; for (let i = 0; i < 6; i++) await tick();
    expect(log.status().pending).toBe(0);
    expect(syncText(log.status()).text).toMatch(/^All changes synced/);
  });
});

describe("the device can't save a change (A&S, slice 4d)", () => {
  it('a failed outbox write keeps the change on screen and says it is lost if the page closes, until the server takes it', async () => {
    const srv = fakeServer(); let online = true; const box = memOutbox();
    box.put = () => Promise.reject(new DOMException('The quota has been exceeded.', 'QuotaExceededError'));
    const log = await open(srv, box, {isOnline: () => online});
    online = false; srv.offline = true;
    await log.append('drawer.opened', {code: 'c3'}); await tick();
    expect(log.state().current_drawer).toBe('C3');
    expect(log.status()).toMatchObject({pending: 1, unsaved: 1});
    expect(syncText(log.status())).toEqual({tone: 'bad', text: "Couldn't save on this device · 1 change lost if this page closes · offline"});
    online = true; srv.offline = false; await log.setOnline(true);
    expect(log.status()).toMatchObject({pending: 0, unsaved: 0});
    expect(syncText(log.status()).text).toMatch(/^All changes synced/);
    expect(srv.events.map(e => e.payload.code)).toEqual(['C3']);
  });
  it("no IndexedDB at all: the log still opens, works in memory, and every change says it can't be saved", async () => {
    const srv = fakeServer(); srv.down = 503;
    const log = await openBatchLog('bat_test', {user: SAM, api: srv.api, ...timers()});
    await log.append('drawer.opened', {code: 'd4'}); await tick();
    expect(log.state().current_drawer).toBe('D4');
    expect(syncText(log.status())).toEqual({tone: 'bad', text: "Couldn't save on this device · 1 change lost if this page closes · not sent: The scanner is busy (503).", retry: true});
    srv.down = 0; await log.retryNow();
    expect(syncText(log.status()).text).toMatch(/^All changes synced/);
  });
  it('the line names why it is still waiting', () => {
    const s = {online: true, signedOut: false, error: null, pending: 2, unsaved: 2};
    expect(syncText(s).text).toBe("Couldn't save on this device · 2 changes lost if this page closes · sending");
    expect(syncText({...s, signedOut: true})).toEqual({tone: 'bad', text: "Couldn't save on this device · 2 changes lost if this page closes · signed out", signIn: true});
    expect(syncText({...s, otherUser: 'Pat'}).text).toBe("Couldn't save on this device · 2 changes lost if this page closes · signed in as Pat now");
  });
});

describe('syncText never claims synced while anything waits', () => {
  const base = {online: true, signedOut: false, error: null, lastSyncAt: '2026-11-28T12:00:00.000Z'};
  it.each([[1, 'info'], [5, 'info']])('%i waiting', (n, tone) => {
    const t = syncText({...base, pending: n});
    expect(t.tone).toBe(tone); expect(t.text).toBe(`${n} change${n === 1 ? '' : 's'} waiting · sending`); expect(t.text).not.toMatch(/synced/i);
  });
  it('nothing waiting and a sync time → synced', () => expect(syncText({...base, pending: 0}, () => '6:00 AM').text).toBe('All changes synced · 6:00 AM'));
  it('error names the real cause and offers Try now', () => expect(syncText({...base, pending: 2, error: 'The scanner is busy (503).'})).toEqual({tone: 'bad', text: 'Not sent: The scanner is busy (503). · 2 changes waiting', retry: true}));
});

describe('shared device (A&S, slice 3): one sorter\'s changes never go out under another sorter\'s session', () => {
  it('every outbox row carries the id of the user who made it', async () => {
    const srv = fakeServer(); srv.offline = true; const box = memOutbox();
    const log = await open(srv, box, {isOnline: () => false});
    await log.append('drawer.opened', {code: 'g1'});
    expect([...box.rows.values()].map(r => r.user_id)).toEqual([SAM.id]);
  });
  it("opening the log holds other users' rows in quarantine (not deleted) and never lists or sends them", async () => {
    const srv = fakeServer(); const box = memOutbox();
    box.rows.set('ce-pat-1', {client_event_id: 'ce-pat-1', batch_id: 'bat_test', user_id: PAT.id, device_id: 'dev-test', type: 'drawer.opened', payload: {code: 'p1'}, n: 0});
    const log = await open(srv, box);
    await tick();
    expect(log.state().drawers).toEqual([]); expect(srv.sent).toEqual([]);
    expect(box.rows.has('ce-pat-1')).toBe(false); expect(box.held.has('ce-pat-1')).toBe(true);
    expect(log.status().held).toBe(1);
  });
  it('when the session changes to another user, nothing is sent and the rows stay on the device', async () => {
    const srv = fakeServer(); const box = memOutbox();
    const log = await open(srv, box);
    srv.me = PAT;
    await log.append('drawer.opened', {code: 'h1'}); await tick();
    expect(srv.sent).toEqual([]); expect(box.rows.size).toBe(1);
    expect(syncText(log.status())).toMatchObject({tone: 'warn', signIn: true, text: 'Signed in as Pat now · 1 change waiting, kept on this device for the sorter who made them'});
  });
  it('held rows come back and are sent when their owner signs in on this device again', async () => {
    const srv = fakeServer(); srv.down = 503; const box = memOutbox();
    const sam = await open(srv, box); await sam.append('drawer.opened', {code: 'k1'}); await tick(); sam.close();
    const pat = await openBatchLog('bat_pat', {user: PAT, outbox: box, api: srv.api, ...timers()}); pat.close();
    expect(box.held.size).toBe(1); expect(srv.sent.length).toBeGreaterThan(0); expect(srv.events).toEqual([]);
    srv.down = 0;
    const back = await open(srv, box);
    expect(box.held.size).toBe(0); expect(back.status().pending).toBe(0);
    expect(srv.events.map(e => e.payload.code)).toEqual(['K1']);
  });
});

describe('the session check before every send (A&S, slice 4)', () => {
  it('/me says 401: nothing is sent, the change stays on the device, the line says Signed out; sent after signing in again', async () => {
    const srv = fakeServer(); const box = memOutbox(); const log = await open(srv, box);
    srv.meFail = 401;
    await log.append('drawer.opened', {code: 'm1'}); await tick();
    expect(srv.posts).toBe(0); expect(box.rows.size).toBe(1);
    expect(syncText(log.status())).toMatchObject({tone: 'warn', signIn: true, text: 'Signed out · 1 change waiting, kept on this device'});
    srv.meFail = 0; await log.retryNow();
    expect(srv.events.map(e => e.payload.code)).toEqual(['M1']); expect(box.rows.size).toBe(0);
  });
  it('/me fails with a 5xx: nothing is sent, the real cause is shown with Try now, and a retry is scheduled', async () => {
    const srv = fakeServer(); const box = memOutbox(); const t = timers();
    const log = await openBatchLog('bat_test', {user: SAM, outbox: box, api: srv.api, ...t});
    srv.meFail = 503;
    await log.append('drawer.opened', {code: 'm2'}); await tick();
    expect(srv.posts).toBe(0); expect(box.rows.size).toBe(1);
    expect(syncText(log.status())).toMatchObject({tone: 'bad', retry: true});
    expect(syncText(log.status()).text).toContain('1 change waiting');
    expect(t.q.some(x => x.ms === 2000)).toBe(true);
    srv.meFail = 0; await log.retryNow();
    expect(srv.events).toHaveLength(1);
  });
  it('offline before a send: neither /me nor the send is tried; both run once the device is back online', async () => {
    const srv = fakeServer(); const box = memOutbox(); let online = true;
    const log = await open(srv, box, {isOnline: () => online});
    const before = srv.meCalls; online = false;
    await log.append('drawer.opened', {code: 'm3'}); await tick();
    expect(srv.meCalls).toBe(before); expect(srv.posts).toBe(0); expect(box.rows.size).toBe(1);
    expect(syncText(log.status()).text).toBe('Offline · 1 change waiting, kept on this device');
    online = true; await log.setOnline(true);
    expect(srv.meCalls).toBe(before + 1); expect(srv.events.map(e => e.payload.code)).toEqual(['M3']);
  });
});
