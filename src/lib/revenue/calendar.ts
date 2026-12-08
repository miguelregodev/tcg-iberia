import { getMadridDateString, parseDateOnly, parseMadridLocalDateTime } from '@/lib/lottery/core';
import type { RevenueDateRange, RevenueScope } from '@/types';

export const REVENUE_TIME_ZONE = 'Europe/Madrid';
export const MAX_REVENUE_RANGE_DAYS = 731;

export class RevenueInputError extends Error {}

export function shiftCalendarDate(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

export function lastSevenRevenueDays(now = new Date()): RevenueDateRange {
  const end = getMadridDateString(now);
  return { start: shiftCalendarDate(end, -6), end };
}

export function parseRevenueRange(start: string | null, end: string | null): RevenueDateRange {
  if (!start || !end || parseDateOnly(start) !== start || parseDateOnly(end) !== end) {
    throw new RevenueInputError('Indica fechas válidas con formato AAAA-MM-DD.');
  }
  if (start > end) {
    throw new RevenueInputError('La fecha inicial no puede ser posterior a la final.');
  }
  // The exclusive upper boundary must also be representable as a four-digit date.
  if (end === '9999-12-31') {
    throw new RevenueInputError('La fecha final debe ser anterior a 9999-12-31.');
  }
  if (shiftCalendarDate(start, MAX_REVENUE_RANGE_DAYS - 1) < end) {
    throw new RevenueInputError(`El rango no puede superar ${MAX_REVENUE_RANGE_DAYS} días.`);
  }
  return { start, end };
}

export function revenueBounds(range: RevenueDateRange): { from: Date; until: Date } {
  const from = parseMadridLocalDateTime(`${range.start}T00:00`);
  const until = parseMadridLocalDateTime(`${shiftCalendarDate(range.end, 1)}T00:00`);
  if (!from || !until) throw new RevenueInputError('El rango de fechas no es válido.');
  return { from, until };
}

export function parseRevenueScope(value: string | null): RevenueScope {
  if (value === 'B2C' || value === 'B2B' || value === 'COMBINED') return value;
  throw new RevenueInputError('Selecciona un canal válido.');
}

export function parseRevenuePage(value: string | null): number {
  if (value === null) return 1;
  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) > 1_000_000) {
    throw new RevenueInputError('La página no es válida.');
  }
  return Number(value);
}
