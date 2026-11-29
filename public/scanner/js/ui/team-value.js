// The only scanner file that may show money (L-40 scope note, Web Boss Nov 29). The server sends a batch's
// estimated_value_cents to team and admin only and leaves it out for sorters, so this shows nothing unless it came.
import {h} from './dom.js';

/** The amount in words for the screen. A currency code Intl refuses still shows the amount, never an error. */
export function valueText(cents, currency) {
  const amount = cents / 100;
  try { return new Intl.NumberFormat('en-US', {style: 'currency', currency}).format(amount); }
  catch { return new Intl.NumberFormat('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2}).format(amount); }
}

/** from = a finish summary or a batch view. Returns null when the server sent no value. */
export function teamValue(from) {
  const cents = from?.estimated_value_cents;
  if (!Number.isInteger(cents) || typeof from.currency !== 'string') return null;
  return h('li', {'data-slot': 'team-value'}, `Estimated value: ${valueText(cents, from.currency)}`);
}
