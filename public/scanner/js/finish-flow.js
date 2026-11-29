// Finish, reopen, export and Processed for one batch (slice 5). The server decides every rule (finish needs every card decided
// and at least one card; only admins export; Processed needs a finished batch); this keeps what the screen shows about them.
import {finishBatch, reopenBatch, markProcessed, createExport, downloadExport, getBatch, reason} from './api.js';

const FORMAT_NAME = {bsx: 'inventory file', csv: 'spreadsheet'};
const PROBLEM = {
  no_cards: () => 'Add at least one card before finishing.',
  cards_undecided: p => `${p.count} ${p.count === 1 ? 'card still needs' : 'cards still need'} Approve, Drop, Set aside or Unknown.`,
  open_batch_exists: () => 'You already have another open batch. Finish it first, then reopen this one.',
  batch_processed: () => 'This batch is Processed, so it can\'t be changed any more.',
  not_finished: () => 'This batch is not finished yet.',
};
const say = (r, what) => (r.status === 401 ? 'You are signed out. Sign in again, then try again.' : PROBLEM[r.problem?.code]?.(r.problem) ?? `${what} didn't work. ${reason(r)}`);

/** Saves a Blob as a file download. The only place the scanner makes a download link. */
export function saveFile(blob, name) {
  const url = URL.createObjectURL(blob); const a = document.createElement('a');
  a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/** deps: {id, log, onChange, focusCard, save}. state: what the finish row and panels read. */
export function createFinishFlow({id, log, onChange, focusCard, save = saveFile}) {
  const state = {busy: null, message: null, tone: 'info', summary: null, info: null, files: [], seen: null};
  const set = (message, tone = 'info') => { state.message = message; state.tone = tone; };
  const done = () => { state.busy = null; onChange(); };

  async function refresh() {
    const r = await getBatch(id);
    if (r.ok) state.info = r.data;
    onChange();
  }
  /** Called on each render with the batch status; reloads the batch's counts when the status changes. */
  function sawStatus(status) {
    if (state.seen === status) return;
    state.seen = status; if (status !== 'open') refresh();
  }

  async function finish() {
    if (state.busy) return;
    state.busy = 'finish'; set('Finishing…'); onChange();
    await log.retryNow();
    if (log.status().pending) { set(`Still saving ${log.status().pending} changes. Try again in a moment.`, 'bad'); return done(); }
    const r = await finishBatch(id);
    if (!r.ok) {
      set(say(r, 'Finishing'), 'bad');
      if (r.problem?.code === 'cards_undecided' && r.problem.first_card_id) focusCard(r.problem.first_card_id);
      return done();
    }
    state.summary = r.data; state.info = r.data.batch; set(null);
    await log.retryNow(); done();
  }
  async function reopen() {
    if (state.busy) return;
    state.busy = 'reopen'; set('Reopening…'); onChange();
    const r = await reopenBatch(id);
    if (!r.ok) { set(say(r, 'Reopening'), 'bad'); return done(); }
    state.summary = null; state.files = []; state.info = r.data; set(null);
    await log.retryNow(); done();
  }
  async function exportAs(format) {
    if (state.busy) return;
    state.busy = format; set(`Making the ${FORMAT_NAME[format]}…`); onChange();
    const made = await createExport(id, format);
    if (!made.ok) { set(say(made, 'The export'), 'bad'); return done(); }
    const file = await downloadExport(made.data.download_url);
    if (!file.ok) { set(say(file, 'The download'), 'bad'); return done(); }
    save(file.blob, made.data.file_name);
    state.files.push({name: made.data.file_name, lots: made.data.lots, left: made.data.left_out, format});
    set(null); await refresh(); done();
  }
  async function process() {
    if (state.busy) return;
    state.busy = 'process'; set('Marking as Processed…'); onChange();
    const r = await markProcessed(id);
    if (!r.ok) { set(say(r, 'Marking as Processed'), 'bad'); return done(); }
    state.info = r.data; set(null);
    await log.retryNow(); done();
  }
  /** "Not now": keeps it Finished and stops asking in this visit. */
  function notNow() { state.notNow = true; set(null); onChange(); }

  return {state, sawStatus, finish, reopen, exportAs, process, notNow, refresh};
}
