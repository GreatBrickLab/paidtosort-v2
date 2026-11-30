// "One reducer" (v1 failure #1): the screens and the server must agree on every batch they both show.
// Runs the browser reducer and the server reducer on the same events and compares what the screens use.
import {describe, it, expect} from 'vitest';
import {reduce as client, normDrawer as clientNorm, drawerKey as clientKey, drawerCodeProblem as clientProblem} from '../../../../../public/scanner/js/shared/reducer.js';
import {reduce as server} from '../../../src/scanner/reducer';
import {normDrawer as serverNorm, drawerKey as serverKey, drawerCodeProblem as serverProblem} from '../../../src/scanner/names';

let seq = 0;
const ev = (type, payload = {}) => ({seq: ++seq, type, payload, user_id: 'usr_sam_test', device_id: null, at: `2026-11-28T12:00:${String(seq % 60).padStart(2, '0')}.000Z`});
const view = s => ({name: s.batch.name, condition: s.batch.condition, status: s.batch.status, owner_id: s.batch.owner_id,
  drawers: s.drawers.map(d => ({code: d.code, order: d.order, photos: s.photos.filter(p => p.drawer === d.code).length})),
  current_drawer: s.current_drawer, photos: s.photos.length, photo_list: s.photos.map(p => ({id: p.id, number: p.number, drawer: p.drawer, boxes: p.boxes})), last_seq: s.last_seq});
const same = events => {
  const c = client(events);
  expect({name: c.name, condition: c.condition, status: c.status, owner_id: c.owner_id, drawers: c.drawers, current_drawer: c.current_drawer, photos: c.photos, photo_list: c.photo_list, last_seq: c.last_seq})
    .toEqual(view(server('bat_test', events)));
};

describe('browser reducer = server reducer', () => {
  it('drawer codes normalize the same way', () => {
    for (const raw of ['3d', ' a-14 ', 'TEST  a1', '', '-x', 'a'.repeat(24), 'a'.repeat(25), 'x/y', 'ab.c_d', 42, null, undefined, '3D\t']) expect(clientNorm(raw), String(raw)).toBe(serverNorm(raw));
    // Drawer-code widening: the same key and the same refusal reason on both sides.
    for (const raw of ['3d', ' a-14 ', 'x/y', 'Shelf 3/Row (A) & B+C, x:1', 'a\r\nb', 'Étagère-2b', 'ſhelf-1', 'x'.repeat(128), 'x'.repeat(129), 'a\tb long enough for no legacy',
      'a\rb', '\u0085x', '   ', '', 42, null, undefined]) {
      expect(clientKey(raw), JSON.stringify(raw)).toBe(serverKey(raw));
      expect(clientProblem(raw), JSON.stringify(raw)).toBe(serverProblem(raw));
    }
  });
  it('marked drawer events (drawer_key a1) use the wide key; unmarked ones replay as before', () => {
    seq = 0;
    const long = 'Shelf 3/Row (A) & B+C, x:1';
    same([ev('batch.created', {name: 'W', condition: 'U'}), ev('drawer.opened', {code: long}), ev('drawer.opened', {code: long, drawer_key: 'a1'}),
      ev('photo.taken', {photo_id: 'pho_cccccccccc', boxes: 2, drawer_code: long, drawer_key: 'a1'}), ev('drawer.opened', {code: 'b2', drawer_key: 'a1'}),
      ev('photo.taken', {photo_id: 'pho_dddddddddd', boxes: 1, drawer_code: long})]);
  });
  it('a batch with drawers, a re-opened drawer, photos and a rename', () => {
    seq = 0;
    same([ev('batch.created', {name: 'Sam 11-28-26', condition: 'N'}), ev('drawer.opened', {code: '3d'}), ev('photo.taken', {photo_id: 'pho_aaaaaaaaaa', boxes: 3}),
      ev('drawer.opened', {code: 'a-14'}), ev('drawer.opened', {code: '3D'}), ev('photo.taken', {photo_id: 'pho_bbbbbbbbbb', boxes: 1, drawer_code: 'a-14'}),
      ev('drawer.opened', {code: 'not/valid'}), ev('batch.renamed', {name: 'Garage bin'})]);
  });
  it('finish, reopen and processed', () => {
    seq = 0;
    same([ev('batch.created', {name: 'X', condition: 'U'}), ev('batch.finished'), ev('batch.reopened'), ev('drawer.opened', {code: 'b2'}), ev('batch.finished'), ev('batch.processed'), ev('batch.reopened')]);
  });
  it('no events', () => { seq = 0; same([]); });
});
