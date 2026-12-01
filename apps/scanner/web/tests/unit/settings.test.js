// Personal settings (v1 failure #9): every key cites a dated Chris decision; unknown keys fail.
import {describe, it, expect} from 'vitest';
import {SETTINGS, validateSettings, defaults, settingsFor, forRole} from '../../../../../public/scanner/js/shared/settings-schema.js';

describe('settings schema', () => {
  it('every key cites a dated Chris decision', () => {
    for (const [k, v] of Object.entries(SETTINGS)) expect(v.decision, k).toMatch(/^Nov \d{1,2}, \d{1,2}:\d{2} (AM|PM): /);
  });
  it('unknown keys are errors and are not kept', () => {
    const r = validateSettings({photoZoom: true, rememberLastDrawer: true, theme: 'dark'});
    expect(r.ok).toBe(false); expect(r.errors).toHaveLength(2);
    expect(r.value).toEqual({...defaults(), theme: 'dark'});
  });
  it('bad values are errors', () => {
    expect(validateSettings({theme: 'purple'}).ok).toBe(false);
    expect(validateSettings({showPartValues: 'yes'}).ok).toBe(false);
  });
  it('part values are off by default', () => expect(defaults().showPartValues).toBe(false));
  it('LOCK part-values setting: team and admin only; a sorter (or no role) never gets it, and a stored true reads as off', () => {
    for (const role of ['SORTER', 'PENDING', undefined, 'admin', 'Admin']) { // roles are UPPER_CASE in the API (P); other spellings are not roles
      expect(settingsFor(role), String(role)).not.toContain('showPartValues');
      expect(forRole({...defaults(), showPartValues: true}, role).showPartValues, String(role)).toBe(false);
    }
    for (const role of ['TEAM', 'ADMIN']) {
      expect(settingsFor(role), role).toContain('showPartValues');
      expect(forRole({...defaults(), showPartValues: true}, role).showPartValues, role).toBe(true);
    }
    expect(settingsFor('SORTER')).toEqual(['theme', 'captureMode']);
  });
  it('theme follows the device by default', () => expect(defaults().theme).toBe('system'));
});
