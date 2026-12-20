/**
 * Per-order Correos delivery punctuality for the admin order list, derived
 * from the live tracking lookups shared with the Shipments backoffice.
 */

import { CLAIM_ELIGIBILITY, type ClaimEligibility } from './delay-analysis';
import { getCorreosShipmentTracking, type ShipmentTracking } from './shipment-tracking';

const LOOKUP_BUDGET_MS = 8_000;

/** `ERROR` = Correos could not be queried for this tracking number. */
export type DeliveryPunctuality = 'ON_TIME' | 'LATE' | 'ERROR';

export interface CorreosDeliveryStatus {
  /** `null` when punctuality cannot be determined yet (in transit or missing admission). */
  punctuality: DeliveryPunctuality | null;
  eligibility: ClaimEligibility;
  admissionLocal: string | null;
  milestoneLocal: string | null;
  businessDaysElapsed: number | null;
  checkedAt: string;
}

export function punctualityFor(eligibility: ClaimEligibility): DeliveryPunctuality | null {
  if (eligibility === CLAIM_ELIGIBILITY.NO) return 'ON_TIME';
  if (eligibility === CLAIM_ELIGIBILITY.YES || eligibility === CLAIM_ELIGIBILITY.PENDING_NO_DELIVERY) {
    return 'LATE';
  }
  if (eligibility === CLAIM_ELIGIBILITY.ERROR_TRACKING_API) return 'ERROR';
  return null;
}

function toStatus(tracking: ShipmentTracking): CorreosDeliveryStatus {
  if (!tracking.ok) {
    return {
      punctuality: 'ERROR',
      eligibility: CLAIM_ELIGIBILITY.ERROR_TRACKING_API,
      admissionLocal: null,
      milestoneLocal: null,
      businessDaysElapsed: null,
      checkedAt: tracking.checkedAt,
    };
  }
  return {
    punctuality: punctualityFor(tracking.eligibility),
    eligibility: tracking.eligibility,
    admissionLocal: tracking.admissionLocal,
    milestoneLocal: tracking.milestoneLocal,
    businessDaysElapsed: tracking.businessDaysElapsed,
    checkedAt: tracking.checkedAt,
  };
}

export async function getCorreosDeliveryStatuses(
  trackingNumbers: string[]
): Promise<Record<string, CorreosDeliveryStatus>> {
  const tracking = await getCorreosShipmentTracking(trackingNumbers, {
    budgetMs: LOOKUP_BUDGET_MS,
    clientOptions: { timeoutMs: 5_000, maxAttempts: 2 },
  });
  return Object.fromEntries(Object.entries(tracking).map(([tn, value]) => [tn, toStatus(value)]));
}
