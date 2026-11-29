// One batch in the list. The open batch is the big top row; the rest are plain rows. Rename is inline (no dialog).
import {h} from './dom.js';

const STATUS = {open: 'Open', finished: 'Finished', processed: 'Processed'};
const day = t => new Date(t).toLocaleDateString('en-US', {month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/Chicago'});
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
export const money = cents => `$${(cents / 100).toFixed(2)}`;

export function countsText(b) {
  const parts = [plural(b.counts.cards, 'card'), plural(b.counts.drawers, 'drawer'), b.condition === 'N' ? 'New' : 'Used'];
  if (Number.isInteger(b.estimated_value_cents)) parts.push(`Est. value ${money(b.estimated_value_cents)}`);
  parts.push(`Started ${day(b.created_at)}`);
  return parts.join(' · ');
}

/** b = API batch; o = {top, mine, renaming, renameError, showOwner} */
export function batchRow(b, o) {
  const canRename = o.mine && b.status !== 'processed';
  const headingId = `batch-h-${b.id}`;
  return h('li', {class: `batch-row${o.top ? ' batch-row-top' : ''}`, 'data-batch-id': b.id, 'aria-labelledby': headingId},
    h('div', {class: 'batch-row-main'},
      h(o.top ? 'h2' : 'h3', {class: 'batch-name', id: headingId, tabindex: '-1'}, b.name),
      h('span', {class: `status status-${b.status}`}, STATUS[b.status] || b.status),
      o.showOwner && !o.mine ? h('span', {class: 'muted'}, b.owner.name) : null),
    h('p', {class: 'muted', 'data-slot': 'row-counts'}, countsText(b)),
    o.renaming ? renameForm(b, o.renameError)
      : h('div', {class: 'row-inline'},
        o.top ? h('a', {class: 'btn btn-gold', href: batchUrl(b.id), 'data-action': 'resume'}, 'Resume', h('span', {class: 'sr-only'}, ` ${b.name}`))
          : h('a', {class: 'btn btn-line', href: batchUrl(b.id), 'data-action': 'open-batch'}, 'Open', h('span', {class: 'sr-only'}, ` ${b.name}`)),
        canRename ? h('button', {type: 'button', class: 'btn btn-line', 'data-action': 'rename'}, 'Rename', h('span', {class: 'sr-only'}, ` ${b.name}`)) : null));
}
export const batchUrl = id => `/scanner/batch?id=${encodeURIComponent(id)}`;

function renameForm(b, error) {
  const id = `rename-${b.id}`;
  return h('form', {class: 'field', 'data-slot': 'rename-form', novalidate: true},
    h('label', {class: 'label', for: id}, 'New name'),
    h('div', {class: 'row-inline'},
      h('input', {class: 'input', id, name: 'name', value: b.name, maxlength: '60', autocomplete: 'off', required: true, 'aria-invalid': error ? 'true' : null, 'aria-describedby': error ? `${id}-err` : null}),
      h('button', {type: 'submit', class: 'btn btn-gold', 'data-action': 'save-name'}, 'Save'),
      h('button', {type: 'button', class: 'btn btn-line', 'data-action': 'cancel-name'}, 'Cancel')),
    error ? h('p', {class: 'field-error', id: `${id}-err`}, error) : null);
}
