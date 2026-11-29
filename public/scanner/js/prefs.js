// Personal settings only (settings-schema.js). Allowed to use localStorage for settings and nothing else.
// The theme key `pts-theme` is the platform's own (PLATFORM-SPEC SH-11), read by theme-boot.js before first paint.
import {validateSettings, defaults, forRole, settingsFor} from './shared/settings-schema.js';

export const KEY = 'pts-scanner-settings';
export function loadPrefs() {
  try { return validateSettings(JSON.parse(localStorage.getItem(KEY) || '{}')).value; } catch { return defaults(); }
}
/** Settings as this person gets them: a setting their role may not have reads as off. */
export const prefsFor = role => forRole(loadPrefs(), role);
export function savePref(key, value, role) {
  if (!settingsFor(role).includes(key)) return {ok: false, errors: [`${key} is not a setting for this role`]};
  const next = validateSettings({...loadPrefs(), [key]: value});
  if (!next.ok) return {ok: false, errors: next.errors};
  try {
    localStorage.setItem(KEY, JSON.stringify(next.value));
    if (key === 'theme') { localStorage.setItem('pts-theme', value); applyTheme(value); }
  } catch { /* private mode: setting lasts for this visit */ }
  return {ok: true, value: next.value};
}
export function applyTheme(choice = loadPrefs().theme) {
  const dark = choice === 'dark' || (choice === 'system' && globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
}
