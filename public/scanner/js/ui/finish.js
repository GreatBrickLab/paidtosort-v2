// Finish row (the live edge) and the finished panel (S2, once the batch is finished). In flow, never floating.
// The server owns the rules; these only show what is possible. Exactly one Finish action exists, and only when it can work.
import {h} from './dom.js';
import {isDecided} from '../shared/cards.js';
import {teamValue} from './team-value.js';

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const say = (state) => (state.message ? h('p', {class: `status-line tone-${state.tone}`, role: 'status', 'data-slot': 'finish-status'}, state.message) : null);

/** What the live edge says about finishing. ro = the batch can't take changes (or isn't yours): no Finish at all. */
export function finishRow({cards, jobs, ro, state}) {
  if (ro) return null;
  const left = cards.filter(c => !isDecided(c));
  const hand = cards.some(c => !isDecided(c) && c.state === 'check_by_hand');
  const named = jobs.filter(j => j.state !== 'done' && !j.cardId).length;
  let body;
  if (!cards.length) body = h('p', {class: 'muted'}, 'Finish shows up here once you have a card and every card is decided.');
  else if (left.length) body = h('div', {class: 'row-inline'},
    h('p', {'data-slot': 'left'}, `${plural(left.length, 'card')} left.`),
    h('button', {type: 'button', class: 'btn btn-gold', 'data-action': 'next-card'}, 'Next card'),
    hand ? h('button', {type: 'button', class: 'btn btn-line', 'data-action': 'next-hand'}, 'Next one to check by hand') : null);
  else if (named) body = h('p', {class: 'muted'}, `${named} photo ${named === 1 ? 'box is' : 'boxes are'} still being named. Finish is here when that is done.`);
  else body = h('div', {class: 'row-inline'},
    h('p', {}, `All ${plural(cards.length, 'card')} decided.`),
    h('button', {type: 'button', class: 'btn btn-gold', 'data-action': 'finish', disabled: Boolean(state.busy)}, 'Finish batch'));
  return h('div', {class: 'stack-sm', 'data-slot': 'finish'}, body, say(state));
}

function summaryList(state, counts) {
  const s = state.summary;
  const rows = [];
  const parts = s?.parts ?? counts.parts, lots = s?.lots ?? counts.lots, drawers = s?.drawers ?? counts.drawers;
  rows.push(`${plural(parts, 'part')} in ${plural(lots, 'lot')}, from ${plural(drawers, 'drawer')}`);
  if (s) rows.push(`${plural(s.new_lots, 'new lot')}`);
  const held = s?.held_figs ?? counts.held;
  if (held) rows.push(`${plural(held, 'held minifig')}`);
  const left = [[counts.dropped, 'dropped'], [counts.set_aside, 'set aside'], [counts.unknown, 'unknown']].filter(([n]) => n).map(([n, w]) => `${n} ${w}`);
  if (left.length) rows.push(`Left out of the file: ${left.join(', ')}`);
  return h('ul', {class: 'plain', 'data-slot': 'finish-summary'}, rows.map(r => h('li', {}, r)), teamValue(s ?? state.info));
}

/** The panel for a finished or Processed batch. who = {mine, canExport, canProcess}. */
export function finishedPanel({status, state, who}) {
  const counts = state.info?.counts;
  const processed = status === 'processed';
  const asked = state.files.length > 0 || (state.info?.exports ?? 0) > 0;
  return h('section', {class: 'panel', 'aria-labelledby': 'finished-h', 'data-slot': 'finished'},
    h('h2', {id: 'finished-h', tabindex: '-1'}, processed ? 'Processed' : 'Batch finished'),
    counts ? summaryList(state, counts) : h('p', {class: 'muted'}, 'Loading the totals…'),
    who.mine && !processed ? h('div', {class: 'row-inline'},
      h('button', {type: 'button', class: 'btn btn-line', 'data-action': 'reopen-batch', disabled: Boolean(state.busy)}, 'Reopen this batch'),
      h('p', {class: 'muted'}, 'Reopen it to add or change cards. You can until it is Processed.')) : null,
    who.canExport ? exportBlock({processed, state, asked, canProcess: who.canProcess}) : null,
    say(state));
}

function exportBlock({processed, state, asked, canProcess}) {
  const files = state.files.length ? h('ul', {class: 'plain', 'data-slot': 'export-files'}, state.files.map(f => h('li', {},
    `Downloaded ${f.name}: ${plural(f.lots, 'lot')}.`, f.left ? ` ${plural(f.left, 'approved lot')} left out because a color or part number is missing.` : ''))) : null;
  const ask = !processed && canProcess && asked && !state.notNow ? h('div', {class: 'row-note', 'data-slot': 'processed-ask'},
    h('p', {}, 'Mark as Processed?'),
    h('div', {class: 'row-inline'},
      h('button', {type: 'button', class: 'btn btn-gold', 'data-action': 'mark-processed', disabled: Boolean(state.busy)}, 'Mark as Processed'),
      h('button', {type: 'button', class: 'btn btn-line', 'data-action': 'processed-not-now'}, 'Not now'))) : null;
  return h('div', {class: 'stack-sm', 'data-slot': 'export'},
    h('h3', {}, 'Download for the inventory'),
    h('p', {class: 'muted'}, 'Each download is a new file. The drawer is in each lot\'s remarks.'),
    h('div', {class: 'row-inline'},
      h('button', {type: 'button', class: 'btn btn-gold', 'data-action': 'export-bsx', disabled: Boolean(state.busy)}, 'Inventory file'),
      h('button', {type: 'button', class: 'btn btn-line', 'data-action': 'export-csv', disabled: Boolean(state.busy)}, 'Spreadsheet')),
    files, ask,
    !processed && canProcess && !asked ? h('p', {class: 'muted'}, 'After a download you can mark the batch Processed.') : null);
}
