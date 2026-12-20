/**
 * Full Correos tracking timelines for the admin Shipments backoffice.
 *
 * Lookups run in a small worker pool with request spacing and a global time
 * budget. Successful results are cached briefly per server instance; `refresh`
 * bypasses the cache so admins can force fresh data from Correos.
 */

import {
  analyzeShipmentEvents,
  getMilestoneType,
  isAdmissionEvent,
  isPreRegisterEvent,
  parseCorreosTimestamp,
  type ClaimEligibility,
  type CorreosTrackingEvent,
  type DeliveryMilestoneType,
} from './delay-analysis';
import { defaultSleep, fetchCorreosTracking, type CorreosTrackingClientOptions } from './tracking-client';
import { sanitizeTrackingNumbers } from './tracking-numbers';

const CONCURRENCY = 4;
const REQUEST_SPACING_MS = 150;
const LOOKUP_BUDGET_MS = 40_000;
const CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_MAX_ENTRIES = 1_000;
const CLIENT_OPTIONS: CorreosTrackingClientOptions = { timeoutMs: 8_000, maxAttempts: 2 };

export interface ShipmentTimelineEvent {
  /** Spanish wall-clock time `YYYY-MM-DDTHH:mm:ss`, or null when unparseable. */
  local: string | null;
  phase: string | null;
  summary: string | null;
  detail: string | null;
  isAdmission: boolean;
  isPreRegister: boolean;
  milestone: DeliveryMilestoneType | null;
}

export type ShipmentTracking =
  | {
      ok: true;
      /**
       * Pre-registration (`Prerregistrado`) time used by the date filters. Null when
       * Correos shows no pre-registration event (no other event is substituted).
       */
      preRegisterLocal: string | null;
      admissionLocal: string | null;
      /** Effective delivery (`Entregado`), never a delivery attempt. */
      deliveredLocal: string | null;
      /** Correos time at which the shipment was made available in a postal mailbox. */
      postalMailboxLocal: string | null;
      /** 2-business-day claim rule, evaluated at `checkedAt`. */
      eligibility: ClaimEligibility;
      businessDaysElapsed: number | null;
      /** First delivery attempt, postal mailbox or delivery used by the claim rule. */
      milestoneLocal: string | null;
      /** Newest first. */
      events: ShipmentTimelineEvent[];
      checkedAt: string;
    }
  | { ok: false; error: string; checkedAt: string };

export interface ShipmentTrackingOptions {
  refresh?: boolean;
  clientOptions?: CorreosTrackingClientOptions;
  budgetMs?: number;
}

const cache = new Map<string, { value: ShipmentTracking; expiresAt: number }>();

export function clearShipmentTrackingCache(): void {
  cache.clear();
}

export function buildShipmentTimeline(events: CorreosTrackingEvent[], checkedAt: Date): ShipmentTracking {
  const parsed = events.map((event, index) => {
    const timestamp = parseCorreosTimestamp(event.eventDate, event.eventTime);
    return {
      index,
      instant: timestamp?.instant.getTime() ?? null,
      event: {
        local: timestamp?.local ?? null,
        phase: event.desPhase?.trim() || null,
        summary: event.summaryText?.trim() || null,
        detail: event.extendedText?.trim() || null,
        isAdmission: isAdmissionEvent(event),
        isPreRegister: isPreRegisterEvent(event),
        milestone: getMilestoneType(event),
      } satisfies ShipmentTimelineEvent,
    };
  });

  const chronological = parsed
    .filter((p) => p.instant !== null)
    .sort((a, b) => a.instant! - b.instant! || a.index - b.index);
  const admission = chronological.find((p) => p.event.isAdmission) ?? null;
  const preRegister = chronological.find((p) => p.event.isPreRegister) ?? null;
  const delivered = chronological.find((p) => p.event.milestone === 'DELIVERED') ?? null;
  const postalMailbox = chronological.find((p) => p.event.milestone === 'POSTAL_MAILBOX') ?? null;

  const undated = parsed.filter((p) => p.instant === null);
  const analysis = analyzeShipmentEvents(events, checkedAt);
  return {
    ok: true,
    preRegisterLocal: preRegister?.event.local ?? null,
    admissionLocal: admission?.event.local ?? null,
    deliveredLocal: delivered?.event.local ?? null,
    postalMailboxLocal: postalMailbox?.event.local ?? null,
    eligibility: analysis.eligibility,
    businessDaysElapsed: analysis.businessDaysElapsed,
    milestoneLocal: analysis.milestone?.local ?? null,
    events: [...chronological.reverse(), ...undated].map((p) => p.event),
    checkedAt: checkedAt.toISOString(),
  };
}

function remember(tracking: string, value: ShipmentTracking, now: number): void {
  if (!value.ok) return;
  if (cache.size >= CACHE_MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(tracking, { value, expiresAt: now + CACHE_TTL_MS });
}

export async function getCorreosShipmentTracking(
  trackingNumbers: string[],
  options: ShipmentTrackingOptions = {}
): Promise<Record<string, ShipmentTracking>> {
  const result: Record<string, ShipmentTracking> = {};
  const pending: string[] = [];
  const now = Date.now();

  for (const tracking of sanitizeTrackingNumbers(trackingNumbers)) {
    const cached = options.refresh ? undefined : cache.get(tracking);
    if (cached && cached.expiresAt > now) result[tracking] = cached.value;
    else pending.push(tracking);
  }

  const clientOptions = { ...CLIENT_OPTIONS, ...options.clientOptions };
  const sleep = clientOptions.sleep ?? defaultSleep;
  const deadline = now + (options.budgetMs ?? LOOKUP_BUDGET_MS);
  let next = 0;

  const worker = async () => {
    while (next < pending.length && Date.now() < deadline) {
      const tracking = pending[next++];
      let value: ShipmentTracking;
      try {
        const lookup = await fetchCorreosTracking(tracking, clientOptions);
        const checkedAt = new Date();
        value = lookup.ok
          ? buildShipmentTimeline(lookup.events, checkedAt)
          : { ok: false, error: lookup.error, checkedAt: checkedAt.toISOString() };
      } catch (error) {
        console.error('[correos-shipments] Unexpected lookup failure:', (error as Error)?.message ?? error);
        value = { ok: false, error: 'Unexpected error while processing tracking data.', checkedAt: new Date().toISOString() };
      }
      result[tracking] = value;
      remember(tracking, value, Date.now());
      if (next < pending.length) await sleep(REQUEST_SPACING_MS);
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, pending.length) }, () => worker()));

  for (const tracking of pending) {
    result[tracking] ??= {
      ok: false,
      error: 'Correos lookup time budget exhausted. Refresh to retry.',
      checkedAt: new Date().toISOString(),
    };
  }
  return result;
}
