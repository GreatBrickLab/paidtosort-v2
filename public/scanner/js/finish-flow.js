// Finish, reopen, export and Processed for one batch (slice 5). The server decides every rule (finish needs every card decided
// and at least one card; only admins export; Processed needs a finished batch); this keeps what the screen shows about them.
import {finishBatch, reopenBatch, markProcessed, createExport, downloadFile, getBatch, isSignedOut, reason, stickyAction} from './api.js';
import {saveBlob} from './save-file.js';
import {LANDED} from './action-retry.js';

const FORMAT_NAME = {bsx: 'inventory file', csv: 'spreadsheet'};
const PROBLEM = {
  no_cards: () => 'Add at least one card before finishing.',
  cards_undecided: p => `${p.count} ${p.count === 1 ? 'card still needs' : 'cards still need'} Approve, Drop, Set aside or Unknown.`,
  open_batch_exists: () => 'You already have another open batch. Finish it first, then reopen this one.',
  batch_finished: () => 'This batch is already finished.',
  batch_processed: () => 'This batch is Processed, so it can\'t be changed any more.',
  not_finished: () => 'This batch is not finished yet.',
  not_an_export: () => 'The download was not the inventory file (a sign-in or network page may have answered). Check your connection, then download it again.',
  download_not_same_origin: () => 'The server refused the download. Reload this page, then download it again.',
};
// Signed out is the shared isSignedOut check (401, or 403 with /me refused too, C1), never a status test of its own.
const say = async (r, what) => (r.problem?.code === 'timeout' ? reason(r) : await isSignedOut(r) ? 'You are signed out. Sign in again, then try again.' : PROBLEM[r.problem?.code]?.(r.problem) ?? `${what} didn't work. ${reason(r)}`);

/** deps: {id, log, onChange, focusCard, save}. state: what the finish row and panels read. */
export function createFinishFlow({id, log, onChange, focusCard, save = saveBlob}) {
  const state = {busy: null, message: null, tone: 'info', summary: null, info: null, files: [], seen: null};
  const finishing = stickyAction();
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
    const r = await finishing.run(key => finishBatch(id, {key}), async () => { const b = await getBatch(id); return b.ok && LANDED.finish(b.data); });
    if (r.already) { set(null); state.focusDone = true; await log.retryNow(); await refresh(); return done(); }
    if (!r.ok) {
      set(await say(r, 'Finishing'), 'bad');
      done();
      if (r.problem?.code === 'cards_undecided' && r.problem.first_card_id) { await log.retryNow(); focusCard(r.problem.first_card_id); }
      return;
    }
    state.summary = r.data; state.info = r.data.batch; state.focusDone = true; set(null);
    await log.retryNow(); done();
  }
  async function reopen() {
    if (state.busy) return;
    state.busy = 'reopen'; set('Reopening…'); onChange();
    const r = await reopenBatch(id);
    if (!r.ok) { set(await say(r, 'Reopening'), 'bad'); return done(); }
    state.summary = null; state.files = []; state.info = r.data; set(null);
    await log.retryNow(); done();
  }
  async function exportAs(format) {
    if (state.busy) return;
    state.busy = format; set(`Making the ${FORMAT_NAME[format]}…`); onChange();
    const made = await createExport(id, format);
    if (!made.ok) { set(await say(made, 'The export'), 'bad'); return done(); }
    const file = await downloadFile(made.data.download_url);
    if (!file.ok) { set(await say(file, 'The download'), 'bad'); await refresh(); return done(); }
    save(file.blob, made.data.file_name);
    state.files.push({name: made.data.file_name, lots: made.data.lots, left: made.data.left_out, format});
    set(null); await refresh(); done();
  }
  async function process() {
    if (state.busy) return;
    state.busy = 'process'; set('Marking as Processed…'); onChange();
    const r = await markProcessed(id);
    if (!r.ok) { set(await say(r, 'Marking as Processed'), 'bad'); return done(); }
    state.info = r.data; set(null);
    await log.retryNow(); done();
  }
  /** "Not now": keeps it Finished and stops asking in this visit. */
  function notNow() { state.notNow = true; set(null); onChange(); }

  return {state, sawStatus, finish, reopen, exportAs, process, notNow, refresh};
}
