// Your settings. Only settings that change something on the screens that exist today are shown (v1 failure #9);
// part values join when values can be shown on cards (slice 6).
import {h} from './dom.js';
import {SETTINGS, settingsFor} from '../shared/settings-schema.js';
import {loadPrefs} from '../prefs.js';

const LABELS = {theme: {label: 'Look', system: 'Follow my device', light: 'Light', dark: 'Dark'}, captureMode: {label: 'Photos and cards', photosFirst: 'Take photos first, decide cards later', oneAtATime: 'Decide each photo\'s cards before the next photo'}};

/** role decides which settings show: values settings are for team and admin only (L-40). */
export function settingsPanel(role, prefs = loadPrefs()) {
  return h('section', {class: 'panel', 'aria-labelledby': 'settings-h'}, h('h2', {id: 'settings-h'}, 'Your settings'),
    Object.entries(LABELS).filter(([key]) => settingsFor(role).includes(key)).map(([key, labels]) => h('div', {class: 'field'},
      h('label', {for: `set-${key}`, class: 'label'}, labels.label),
      h('select', {id: `set-${key}`, class: 'input', 'data-action': `setting-${key}`},
        SETTINGS[key].values.map(v => h('option', {value: v, selected: prefs[key] === v}, labels[v]))))));
}
