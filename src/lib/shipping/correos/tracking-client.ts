/**
 * Correos public tracking API client.
 *
 * Never throws: every failure (network, timeout, HTTP error, invalid JSON,
 * unknown shipment, Correos-level error) is returned as `{ ok: false }` so a
 * single shipment can never abort a batch.
 */

import type { CorreosTrackingEvent } from './delay-analysis';
import { isValidTrackingNumber, normalizeTrackingNumber } from './tracking-numbers';

export const CORREOS_TRACKING_API_URL =
  'https://api1.correos.es/digital-services/searchengines/api/v1/envios';

export type CorreosTrackingLookup =
  | { ok: true; shipmentCode: string | null; events: CorreosTrackingEvent[]; associatedTrackingNumber: string | null }
  | { ok: false; error: string };

export interface CorreosTrackingClientOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxAttempts?: number;
  /** Base delay for exponential backoff between retries. */
  retryBaseDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_ATTEMPTS = 3;
const DEFAULT_RETRY_BASE_DELAY_MS = 1_000;
const MAX_RETRY_AFTER_MS = 10_000;

export const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

type AttemptResult = CorreosTrackingLookup & { retryable?: boolean; retryAfterMs?: number };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function optionalString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function toTrackingEvent(value: unknown): CorreosTrackingEvent | null {
  if (!isRecord(value)) return null;
  return {
    eventDate: optionalString(value.eventDate),
    eventTime: optionalString(value.eventTime),
    desPhase: optionalString(value.desPhase),
    colour: optionalString(value.colour),
    summaryText: optionalString(value.summaryText),
    extendedText: optionalString(value.extendedText),
  };
}

/** Extracts the shipment matching `trackingNumber` from a raw Correos response body. */
export function parseCorreosTrackingResponse(
  body: unknown,
  trackingNumber: string
): CorreosTrackingLookup {
  if (!isRecord(body) || !Array.isArray(body.shipment)) {
    return { ok: false, error: 'Invalid Correos response (missing shipment list).' };
  }
  const shipments = body.shipment.filter(isRecord);
  if (shipments.length === 0) {
    return { ok: false, error: 'Shipment not found in Correos.' };
  }

  const wanted = trackingNumber.trim().toUpperCase();
  const shipment =
    shipments.find((s) => optionalString(s.shipmentCode)?.trim().toUpperCase() === wanted) ??
    shipments[0];

  if (isRecord(shipment.error)) {
    const code = shipment.error.errorCode;
    const codeText = code == null ? '' : String(code).trim();
    if (codeText !== '' && codeText !== '0') {
      const description = optionalString(shipment.error.errorDesc)?.trim();
      return {
        ok: false,
        error: `Correos error ${codeText}${description ? `: ${description}` : ''}`,
      };
    }
  }

  const events = Array.isArray(shipment.events)
    ? shipment.events.map(toTrackingEvent).filter((e): e is CorreosTrackingEvent => e !== null)
    : [];

  const shipmentCode = optionalString(shipment.shipmentCode);
  const currentCode = normalizeTrackingNumber(shipmentCode);
  let associatedTrackingNumber: string | null = null;
  if (Array.isArray(shipment.associatedShipments)) {
    for (const associated of shipment.associatedShipments) {
      if (!isRecord(associated)) continue;
      const code = normalizeTrackingNumber(optionalString(associated.shipmentCode));
      if (code && code !== wanted && code !== currentCode && isValidTrackingNumber(code)) {
        associatedTrackingNumber = code;
        break;
      }
    }
  }
  return { ok: true, shipmentCode, events, associatedTrackingNumber };
}

function parseRetryAfterMs(header: string | null): number | undefined {
  if (!header) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, MAX_RETRY_AFTER_MS);
  const date = Date.parse(header);
  if (Number.isNaN(date)) return undefined;
  return Math.min(Math.max(0, date - Date.now()), MAX_RETRY_AFTER_MS);
}

async function attemptLookup(
  trackingNumber: string,
  fetchImpl: typeof fetch,
  timeoutMs: number
): Promise<AttemptResult> {
  const url = `${CORREOS_TRACKING_API_URL}?text=${encodeURIComponent(trackingNumber)}&language=ES`;
  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const name = (error as { name?: string })?.name;
    const timedOut = name === 'TimeoutError' || name === 'AbortError';
    return {
      ok: false,
      retryable: true,
      error: timedOut ? `Correos request timed out after ${timeoutMs} ms.` : 'Network error contacting Correos.',
    };
  }

  // Correos answers 204 No Content for unknown tracking numbers.
  if (response.status === 204 || response.status === 404) {
    return { ok: false, error: 'Shipment not found in Correos.' };
  }
  if (response.status === 429 || response.status >= 500) {
    return {
      ok: false,
      retryable: true,
      retryAfterMs: parseRetryAfterMs(response.headers.get('retry-after')),
      error: `Correos HTTP ${response.status}.`,
    };
  }
  if (!response.ok) {
    return { ok: false, error: `Correos HTTP ${response.status}.` };
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return { ok: false, retryable: true, error: 'Invalid JSON returned by Correos.' };
  }
  return parseCorreosTrackingResponse(body, trackingNumber);
}

export async function fetchCorreosTracking(
  trackingNumber: string,
  options: CorreosTrackingClientOptions = {}
): Promise<CorreosTrackingLookup> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxAttempts = Math.max(1, options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS);
  const baseDelay = options.retryBaseDelayMs ?? DEFAULT_RETRY_BASE_DELAY_MS;
  const sleep = options.sleep ?? defaultSleep;

  let last: AttemptResult = { ok: false, error: 'Correos lookup not attempted.' };
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    last = await attemptLookup(trackingNumber, fetchImpl, timeoutMs);
    if (last.ok || !last.retryable || attempt === maxAttempts) break;
    await sleep(last.retryAfterMs ?? baseDelay * 2 ** (attempt - 1));
  }

  if (last.ok) return last;
  return { ok: false, error: last.error };
}
