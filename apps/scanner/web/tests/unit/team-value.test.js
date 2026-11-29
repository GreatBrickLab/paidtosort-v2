// The team-only value text (L-40 scope note): it never throws, whatever currency code the server sends.
import {describe, it, expect} from 'vitest';
import {valueText} from '../../../../../public/scanner/js/ui/team-value.js';

describe('team value text', () => {
  it('formats a known currency', () => {
    expect(valueText(240, 'USD')).toBe('$2.40');
    expect(valueText(123456, 'USD')).toBe('$1,234.56');
  });
  it('falls back to the plain amount when the currency code is invalid, and never throws', () => {
    for (const bad of ['US', 'USDX', 'u$d', '', '<b>', '12']) {
      expect(() => valueText(240, bad), bad).not.toThrow();
      expect(valueText(240, bad), bad).toBe('2.40');
    }
    expect(valueText(0, 'X')).toBe('0.00');
  });
});
