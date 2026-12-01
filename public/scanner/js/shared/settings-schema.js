// Personal settings. Every key must cite a dated Chris decision in DECISIONS.md (v1 failure #9: leftover settings).
// Unknown keys are rejected, not kept.
export const SETTINGS = Object.freeze({
  showPartValues: {type: 'boolean', default: false, roles: ['TEAM', 'ADMIN'], decision: 'Nov 23, 2:25 PM: part card values are a per-sorter setting, off by default'},
  theme: {type: 'enum', values: ['system', 'light', 'dark'], default: 'system', decision: 'Nov 23, 3:15 PM: dark mode follows the phone and can be changed in settings'},
  captureMode: {type: 'enum', values: ['photosFirst', 'oneAtATime'], default: 'photosFirst', decision: 'Nov 23, 2:29 PM: photos-first or one-at-a-time is a personal setting'},
});

/** The setting keys this role may see and change. A key with `roles` is hidden from every other role, and from no role at all. */
export const settingsFor = role => Object.keys(SETTINGS).filter(k => !SETTINGS[k].roles || SETTINGS[k].roles.includes(role));
/** Settings as this role gets them: a key the role may not have reads as its default, whatever is stored. */
export const forRole = (value, role) => Object.fromEntries(Object.entries(value).map(([k, v]) => [k, settingsFor(role).includes(k) ? v : SETTINGS[k]?.default]));

export const defaults = () => Object.fromEntries(Object.entries(SETTINGS).map(([k, v]) => [k, v.default]));

/** Returns {ok, value, errors}. Unknown keys and bad values are errors; missing keys get defaults. */
export function validateSettings(input) {
  const errors = []; const value = defaults();
  if (!input || typeof input !== 'object') return {ok: true, value, errors};
  for (const [k, v] of Object.entries(input)) {
    const def = SETTINGS[k];
    if (!def) { errors.push(`unknown setting: ${k}`); continue; }
    if (def.type === 'boolean' && typeof v !== 'boolean') { errors.push(`${k} must be true or false`); continue; }
    if (def.type === 'enum' && !def.values.includes(v)) { errors.push(`${k} must be one of ${def.values.join(', ')}`); continue; }
    value[k] = v;
  }
  return {ok: errors.length === 0, value, errors};
}
