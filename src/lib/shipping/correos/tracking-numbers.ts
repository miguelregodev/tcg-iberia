export const MAX_TRACKING_NUMBERS_PER_REQUEST = 100;
const TRACKING_NUMBER_PATTERN = /^[A-Z0-9]{6,40}$/;

export function normalizeTrackingNumber(value: string | null | undefined): string | null {
  const normalized = value?.trim().toUpperCase() ?? '';
  return normalized.length > 0 ? normalized : null;
}

/** True for a normalized tracking number with a plausible Correos format. */
export function isValidTrackingNumber(value: string): boolean {
  return TRACKING_NUMBER_PATTERN.test(value);
}

/** Normalizes, validates and deduplicates tracking numbers; invalid values are dropped. */
export function sanitizeTrackingNumbers(values: string[]): string[] {
  const unique = new Set<string>();
  for (const value of values) {
    const tracking = normalizeTrackingNumber(value);
    if (tracking && isValidTrackingNumber(tracking)) unique.add(tracking);
    if (unique.size >= MAX_TRACKING_NUMBERS_PER_REQUEST) break;
  }
  return [...unique];
}
