// The batch as the screens see it: reduce(server events, then this device's outbox). Same rules as the server's
// src/scanner/reducer.ts for every event type the screens show so far; web/tests/unit/reducer-parity.test.js runs both
// on the same events and fails if they disagree. Cards join in slice 4.
export const DRAWER_RE = /^[A-Z0-9][A-Z0-9 ._-]{0,23}$/;

/** Drawer codes are UPPER case (`3d` is `3D`). Returns null when the label can't be a drawer code. */
export function normDrawer(raw) {
  const code = String(raw ?? '').trim().replace(/\s+/g, ' ').toUpperCase();
  return DRAWER_RE.test(code) ? code : null;
}

export function reduce(events) {
  const s = {name: '', condition: 'U', status: 'open', owner_id: '', created_at: '', drawers: [], current_drawer: null, photos: 0, photo_list: [], last_seq: 0};
  for (const e of events) {
    const p = e.payload || {};
    if (e.seq > s.last_seq) s.last_seq = e.seq;
    switch (e.type) {
      case 'batch.created': Object.assign(s, {name: String(p.name || ''), condition: p.condition === 'N' ? 'N' : 'U', owner_id: e.user_id ?? '', created_at: e.at}); break;
      case 'batch.renamed': if (p.name) s.name = String(p.name).slice(0, 60); break;
      case 'drawer.opened': {
        const code = normDrawer(p.code); if (!code) break;
        if (!s.drawers.some(d => d.code === code)) s.drawers.push({code, order: s.drawers.length, photos: 0});
        s.current_drawer = code; break;
      }
      case 'photo.taken': {
        const drawer = normDrawer(p.drawer_code) ?? s.current_drawer; if (!drawer || !p.photo_id) break;
        s.photos++; const d = s.drawers.find(x => x.code === drawer); if (d) d.photos++;
        s.photo_list.push({id: String(p.photo_id), number: s.photos, drawer, boxes: p.boxes | 0}); break;
      }
      case 'batch.finished': s.status = 'finished'; break;
      case 'batch.reopened': if (s.status === 'finished') s.status = 'open'; break;
      case 'batch.processed': s.status = 'processed'; break;
      default: break;
    }
  }
  return s;
}
