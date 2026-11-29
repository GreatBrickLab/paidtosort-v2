// The batch's cards as the server works them out (names, colors, badges, merges, allowed decisions), refetched whenever
// the batch log has moved on or a naming job finished. Nothing here is stored; a reload fetches them again.
import {listCards} from './api.js';

export function createCardStore(batchId, {onChange = () => {}, api = {listCards}} = {}) {
  let cards = []; let seenSeq = -1; let loadedSeq = 0; let running = null; let again = false; let error = null;
  async function load() {
    const all = [];
    for (let cursor; ;) {
      const r = await api.listCards(batchId, {cursor});
      if (!r.ok) { error = r; return false; }
      all.push(...r.data.data);
      if (!r.data.has_more) break;
      cursor = r.data.next_cursor;
    }
    cards = all; error = null; return true;
  }
  async function refresh() {
    if (running) { again = true; return running; }
    running = (async () => { do { again = false; const at = Math.max(seenSeq, 0); if (await load()) loadedSeq = at; } while (again); onChange(); })();
    try { await running; } finally { running = null; }
  }
  return {
    list: () => cards,
    /** The log position these cards were fetched at: later events still need laying on top. */
    loadedSeq: () => loadedSeq,
    error: () => error,
    refresh,
    /** Refetches when the server's log has new events (this device's or another's). */
    seen(seq) { if (seq !== seenSeq) { seenSeq = seq; return refresh(); } return running; },
  };
}
