/**
 * Date-range helpers for the Shipments backoffice filters (client-safe, no server deps).
 *
 * Ranges are inclusive Spanish calendar dates (`YYYY-MM-DD`) compared against the
 * Correos pre-registration (`Prerregistrado`) event date. That date only exists in
 * Correos, so every Correos shipment is checked live and matched exactly.
 */

export interface LocalDateRange {
  from: string;
  to: string;
}

export function isIsoLocalDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** Both bounds valid and `from <= to`, otherwise null. */
export function parseLocalDateRange(from: unknown, to: unknown): LocalDateRange | null {
  if (!isIsoLocalDate(from) || !isIsoLocalDate(to) || from > to) return null;
  return { from, to };
}

/** Exports are limited to dates within a single calendar month. */
export function isWithinSingleMonth(range: LocalDateRange): boolean {
  return range.from.slice(0, 7) === range.to.slice(0, 7);
}

/** `local` is a Spanish wall-clock `YYYY-MM-DD...` value. */
export function isLocalDateInRange(local: string | null | undefined, range: LocalDateRange): boolean {
  if (!local) return false;
  const day = local.slice(0, 10);
  return day >= range.from && day <= range.to;
}

/** First and last day of the month containing `localDate` (`YYYY-MM-DD`). */
export function monthRangeOf(localDate: string): LocalDateRange {
  const [year, month] = localDate.split('-').map(Number);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const prefix = localDate.slice(0, 7);
  return { from: `${prefix}-01`, to: `${prefix}-${String(lastDay).padStart(2, '0')}` };
}
