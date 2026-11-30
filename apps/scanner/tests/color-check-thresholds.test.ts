// Slice 6d.2 (A&S #48 L1). The thresholds are written here as plain numbers, not read from the exported constants, so changing
// a constant, or turning off the runner-up rule, fails this file instead of moving with it.
import { describe, expect, test } from 'vitest';
import { colorChoices } from '../src/scanner/color-guess';

const g = (...r: [number, number][]) => ({ algo: 'gbl-lab-v1', ranked: r.map(([color_id, fit]) => ({ color_id, fit })) });
const BRICK = [5, 11, 1, 7];
const sure = (...r: [number, number][]) => colorChoices(g(...r), '3001', BRICK).sure;

describe('color check thresholds', () => {
  test('LOCK color-check-thresholds: top under 0.40 or runner-up over 0.8 of the top means Check color', () => {
    expect(sure([7, 0.4], [5, 0])).toBe(true);
    expect(sure([7, 0.39], [5, 0])).toBe(false);
    expect(sure([7, 0.9], [5, 0.72])).toBe(true);
    expect(sure([7, 0.9], [5, 0.73])).toBe(false);
    expect(sure([7, 0.9], [5, 0.9])).toBe(false);
    expect(sure([3, 0.99], [7, 0.9], [5, 0.85])).toBe(false);
    expect(colorChoices({ ...g([7, 0.9], [5, 0.1]), algo: 'something-else' }, '3001', BRICK).sure).toBe(false);
  });
});
