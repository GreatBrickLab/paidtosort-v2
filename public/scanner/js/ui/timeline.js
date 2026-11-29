// The batch IS the list (DESIGN-ROUND2 Concept A): drawers are dividers in one list, never pages of their own (v1 failure #17).
// Photo markers and cards join the same list in slices 3 and 4.
import {h} from './dom.js';

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

export function timeline(state) {
  if (!state.drawers.length) return h('p', {class: 'muted', 'data-slot': 'no-drawers'}, 'No drawers yet.');
  return h('ol', {class: 'plain timeline', 'aria-label': 'Drawers in this batch'}, state.drawers.map(d => {
    const current = d.code === state.current_drawer;
    return h('li', {class: `divider${current ? ' divider-current' : ''}`, id: `drawer-${d.code.replace(/[^A-Z0-9_-]/g, '_')}`, 'data-drawer': d.code},
      h('h3', {class: 'divider-name'}, 'Drawer ', h('span', {class: 'mono'}, d.code)),
      current ? h('span', {class: 'status status-open'}, 'Open now') : null,
      h('span', {class: 'muted'}, d.photos ? plural(d.photos, 'photo') : 'No photos yet'));
  }));
}
