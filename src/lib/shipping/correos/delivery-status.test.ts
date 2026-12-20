import { afterEach, describe, expect, it, vi } from 'vitest';
import enEntregaFixture from './__fixtures__/envio_en_entrega.json';
import { CLAIM_ELIGIBILITY } from './delay-analysis';
import { getCorreosDeliveryStatuses, punctualityFor } from './delivery-status';
import { clearShipmentTrackingCache } from './shipment-tracking';
import { sanitizeTrackingNumbers } from './tracking-numbers';

afterEach(() => {
  vi.unstubAllGlobals();
  clearShipmentTrackingCache();
});

describe('punctualityFor', () => {
  it('maps claim statuses to on-time / late / error, and undetermined outcomes to no icon', () => {
    expect(punctualityFor(CLAIM_ELIGIBILITY.NO)).toBe('ON_TIME');
    expect(punctualityFor(CLAIM_ELIGIBILITY.YES)).toBe('LATE');
    expect(punctualityFor(CLAIM_ELIGIBILITY.PENDING_NO_DELIVERY)).toBe('LATE');
    expect(punctualityFor(CLAIM_ELIGIBILITY.ERROR_TRACKING_API)).toBe('ERROR');
    expect(punctualityFor(CLAIM_ELIGIBILITY.PENDING_IN_TRANSIT)).toBeNull();
    expect(punctualityFor(CLAIM_ELIGIBILITY.ERROR_MISSING_ADMISSION)).toBeNull();
  });
});

describe('sanitizeTrackingNumbers', () => {
  it('normalizes, deduplicates and drops malformed values', () => {
    expect(sanitizeTrackingNumbers([' pk123456 ', 'PK123456', 'bad value', '', 'x'])).toEqual(['PK123456']);
  });
});

describe('getCorreosDeliveryStatuses', () => {
  it('derives punctuality and the claim milestone from the live Correos lookup', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(enEntregaFixture), { status: 200 })));

    const statuses = await getCorreosDeliveryStatuses(['pklate00001']);

    expect(statuses.PKLATE00001).toMatchObject({
      punctuality: 'LATE',
      eligibility: CLAIM_ELIGIBILITY.YES,
      admissionLocal: '2026-12-11T09:07:23',
      milestoneLocal: '2026-12-18T11:42:33',
      businessDaysElapsed: 5,
    });
  });

  it('flags shipments Correos cannot answer for as errors', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 204 })));

    const statuses = await getCorreosDeliveryStatuses(['PKMISSING01']);

    expect(statuses.PKMISSING01).toMatchObject({
      punctuality: 'ERROR',
      eligibility: CLAIM_ELIGIBILITY.ERROR_TRACKING_API,
    });
  });
});
