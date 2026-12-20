import { describe, expect, it } from 'vitest';
import {
  isLocalDateInRange,
  isWithinSingleMonth,
  monthRangeOf,
  parseLocalDateRange,
} from './date-range';

describe('parseLocalDateRange', () => {
  it('accepts ordered calendar dates and rejects invalid or reversed ones', () => {
    expect(parseLocalDateRange('2026-12-01', '2026-12-31')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(parseLocalDateRange('2026-12-31', '2026-12-01')).toBeNull();
    expect(parseLocalDateRange('2026-02-30', '2026-03-01')).toBeNull();
    expect(parseLocalDateRange('01/12/2026', '2026-12-31')).toBeNull();
    expect(parseLocalDateRange(null, '2026-12-31')).toBeNull();
  });
});

describe('isWithinSingleMonth', () => {
  it('allows at most the 1st to the last day of one month', () => {
    expect(isWithinSingleMonth({ from: '2026-12-01', to: '2026-12-31' })).toBe(true);
    expect(isWithinSingleMonth({ from: '2026-11-30', to: '2026-12-01' })).toBe(false);
    expect(isWithinSingleMonth({ from: '2025-12-01', to: '2026-12-31' })).toBe(false);
  });
});

describe('isLocalDateInRange', () => {
  it('compares Spanish calendar days inclusively', () => {
    const december = { from: '2026-12-01', to: '2026-12-31' };
    expect(isLocalDateInRange('2026-12-01T00:00:00', december)).toBe(true);
    expect(isLocalDateInRange('2026-12-31T23:59:59', december)).toBe(true);
    expect(isLocalDateInRange('2026-11-30T23:59:59', december)).toBe(false);
    expect(isLocalDateInRange(null, december)).toBe(false);
  });
});

describe('monthRangeOf', () => {
  it('handles month lengths and leap years', () => {
    expect(monthRangeOf('2028-02-10')).toEqual({ from: '2028-02-01', to: '2028-02-29' });
    expect(monthRangeOf('2026-12-15')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
  });
});
