import { describe, expect, it } from 'vitest';
import { roundToCents, toCents } from './money';

describe('money helpers', () => {
  it('converts dollars to integer cents', () => {
    expect(toCents(12.345)).toBe(1235);
    expect(toCents(-12.345)).toBe(-1234);
  });

  it('rounds dollar values to cents', () => {
    expect(roundToCents(12.345)).toBe(12.35);
    expect(roundToCents(0.1 + 0.2)).toBe(0.3);
  });
});
