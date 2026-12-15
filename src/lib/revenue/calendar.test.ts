import { describe, expect, it } from 'vitest';
import {
  lastSevenRevenueDays, parseRevenuePage, parseRevenueRange, parseRevenueScope,
  revenueBounds, RevenueInputError,
} from './calendar';

describe('revenue calendar', () => {
  it('defaults to seven Madrid calendar days including today, across a year boundary', () => {
    expect(lastSevenRevenueDays(new Date('2026-12-31T23:30:00Z')))
      .toEqual({ start: '2026-12-26', end: '2027-01-01' });
  });

  it.each([
    ['2026-03-29', '2026-03-28T23:00:00.000Z', '2026-03-29T22:00:00.000Z', 23],
    ['2026-10-25', '2026-10-24T22:00:00.000Z', '2026-10-25T23:00:00.000Z', 25],
    ['2026-12-08', '2026-12-07T23:00:00.000Z', '2026-12-08T23:00:00.000Z', 24],
  ])('uses inclusive Madrid midnights and an exclusive next day for %s', (date, start, end, hours) => {
    const bounds = revenueBounds(parseRevenueRange(date, date));
    expect(bounds.from.toISOString()).toBe(start);
    expect(bounds.until.toISOString()).toBe(end);
    expect((bounds.until.getTime() - bounds.from.getTime()) / 3_600_000).toBe(hours);
  });

  it.each([
    [null, '2026-12-08'], ['', '2026-12-08'], ['2026-02-29', '2026-03-01'],
    ['2026-12-09', '2026-12-08'], ['2026-12-08T00:00:00Z', '2026-12-09'],
    ['2026-12-08 ', '2026-12-09'], ['2026-12-08', '9999-12-31'], ['2024-01-01', '2026-01-01'],
  ])('rejects invalid date inputs %s / %s', (start, end) => {
    expect(() => parseRevenueRange(start, end)).toThrow(RevenueInputError);
  });

  it('accepts ranges up to the maximum span', () => {
    expect(parseRevenueRange('2024-01-01', '2025-12-31')).toEqual({ start: '2024-01-01', end: '2025-12-31' });
  });

  it('validates detail scope and pagination', () => {
    expect(parseRevenueScope('COMBINED')).toBe('COMBINED');
    expect(parseRevenuePage(null)).toBe(1);
    expect(parseRevenuePage('2')).toBe(2);
    for (const value of ['paid', '', null]) expect(() => parseRevenueScope(value)).toThrow(RevenueInputError);
    for (const value of ['0', '-1', '1.5', '2abc', '1000001']) {
      expect(() => parseRevenuePage(value)).toThrow(RevenueInputError);
    }
  });
});
