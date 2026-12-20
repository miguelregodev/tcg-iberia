import { describe, expect, it } from 'vitest';
import deliveredFixture from './__fixtures__/envio_entregado.json';
import mailboxFixture from './__fixtures__/envio_en_entrega.json';
import {
  CLAIM_ELIGIBILITY,
  analyzeShipmentEvents,
  parseCorreosTimestamp,
  type CorreosTrackingEvent,
} from './delay-analysis';

const ADMISSION: CorreosTrackingEvent = {
  desPhase: 'EN CAMINO',
  colour: 'V',
  summaryText: 'Admitido.',
  extendedText: 'El envío ha tenido admisión en origen.',
};
const ATTEMPT: CorreosTrackingEvent = {
  desPhase: 'EN ENTREGA',
  colour: 'V',
  summaryText: 'Realizado intento de entrega',
  extendedText: 'Destinatario ausente, se procederá a nuevo intento',
};
const DELIVERED: CorreosTrackingEvent = {
  desPhase: 'ENTREGADO',
  colour: 'V',
  summaryText: 'Entregado',
  extendedText: 'Envío entregado al destinatario o autorizado',
};
const at = (event: CorreosTrackingEvent, eventDate: string, eventTime: string) => ({
  ...event,
  eventDate,
  eventTime,
});
const NOW = new Date('2026-12-19T12:00:00Z');

describe('parseCorreosTimestamp', () => {
  it('interprets Correos wall-clock values in Europe/Madrid, across DST', () => {
    expect(parseCorreosTimestamp('14/12/2026', '11:03:34')).toEqual({
      instant: new Date('2026-12-14T10:03:34Z'),
      local: '2026-12-14T11:03:34',
    });
    expect(parseCorreosTimestamp('14/07/2026', '11:03:34')?.instant).toEqual(
      new Date('2026-07-14T09:03:34Z')
    );
  });

  it('rejects malformed or impossible values', () => {
    expect(parseCorreosTimestamp('31/02/2026', '10:00:00')).toBeNull();
    expect(parseCorreosTimestamp('2026-12-14', '10:00:00')).toBeNull();
    expect(parseCorreosTimestamp('14/12/2026', '25:00:00')).toBeNull();
    expect(parseCorreosTimestamp(null, '10:00:00')).toBeNull();
  });
});

describe('analyzeShipmentEvents', () => {
  it('uses the first delivery attempt rather than the later delivery (real response)', () => {
    const result = analyzeShipmentEvents(deliveredFixture.shipment[0].events, NOW);
    expect(result.admission?.local).toBe('2026-12-14T11:03:34');
    expect(result.milestone).toMatchObject({ type: 'DELIVERY_ATTEMPT', local: '2026-12-15T10:35:44' });
    expect(result.eligibility).toBe(CLAIM_ELIGIBILITY.NO);
  });

  it('uses the postal mailbox event, ignoring pre-registration (real response)', () => {
    const result = analyzeShipmentEvents(mailboxFixture.shipment[0].events, NOW);
    expect(result.admission?.local).toBe('2026-12-11T09:07:23');
    expect(result.milestone).toMatchObject({ type: 'POSTAL_MAILBOX', local: '2026-12-18T11:42:33' });
    expect(result.eligibility).toBe(CLAIM_ELIGIBILITY.YES);
  });

  it('counts weekdays by date: more than 2 business days is YES', () => {
    // Mon 14/12/2026 -> Thu 17/12 = 3 business days (even if under 72h).
    const admitted = at(ADMISSION, '14/12/2026', '23:00:00');
    expect(
      analyzeShipmentEvents([admitted, at(DELIVERED, '17/12/2026', '08:00:00')], NOW)
    ).toMatchObject({ eligibility: CLAIM_ELIGIBILITY.YES, businessDaysElapsed: 3 });
    // Mon 14/12 -> Wed 16/12 23:59 = 2 business days.
    expect(
      analyzeShipmentEvents([admitted, at(DELIVERED, '16/12/2026', '23:59:59')], NOW)
    ).toMatchObject({ eligibility: CLAIM_ELIGIBILITY.NO, businessDaysElapsed: 2 });
  });

  it('skips weekends: Friday admission counts Monday as the first day', () => {
    const friday = at(ADMISSION, '11/12/2026', '09:00:00');
    expect(
      analyzeShipmentEvents([friday, at(ATTEMPT, '15/12/2026', '20:00:00')], NOW)
    ).toMatchObject({ eligibility: CLAIM_ELIGIBILITY.NO, businessDaysElapsed: 2 });
    expect(
      analyzeShipmentEvents([friday, at(ATTEMPT, '16/12/2026', '08:00:00')], NOW)
    ).toMatchObject({ eligibility: CLAIM_ELIGIBILITY.YES, businessDaysElapsed: 3 });
  });

  it('counts weekdays only, independent of DST hour shifts', () => {
    // Fri 27/03/2026 -> Tue 31/03 across the DST change = Mon + Tue = 2.
    const result = analyzeShipmentEvents(
      [at(ADMISSION, '27/03/2026', '12:00:00'), at(DELIVERED, '31/03/2026', '12:00:00')],
      NOW
    );
    expect(result.elapsedMs).toBe(95 * 3_600_000);
    expect(result).toMatchObject({ eligibility: CLAIM_ELIGIBILITY.NO, businessDaysElapsed: 2 });
  });

  it('picks the chronologically earliest milestone even if events are unordered', () => {
    const result = analyzeShipmentEvents(
      [
        at(DELIVERED, '18/12/2026', '10:00:00'),
        at(ADMISSION, '14/12/2026', '09:00:00'),
        at(ATTEMPT, '15/12/2026', '10:00:00'),
      ],
      NOW
    );
    expect(result.milestone?.type).toBe('DELIVERY_ATTEMPT');
  });

  it('requires all criteria, not just the phase', () => {
    const result = analyzeShipmentEvents(
      [
        at(ADMISSION, '14/12/2026', '09:00:00'),
        at({ ...ATTEMPT, colour: 'R' }, '15/12/2026', '10:00:00'),
        at({ ...DELIVERED, extendedText: 'Otro texto' }, '15/12/2026', '11:00:00'),
      ],
      NOW
    );
    expect(result.milestone).toBeNull();
  });

  it('marks long-running undelivered shipments as pending, never as eligible', () => {
    const overdue = analyzeShipmentEvents([at(ADMISSION, '14/12/2026', '09:00:00')], NOW);
    expect(overdue.eligibility).toBe(CLAIM_ELIGIBILITY.PENDING_NO_DELIVERY);
    const recent = analyzeShipmentEvents([at(ADMISSION, '18/12/2026', '09:00:00')], NOW);
    expect(recent.eligibility).toBe(CLAIM_ELIGIBILITY.PENDING_IN_TRANSIT);
  });

  it('uses the Spanish calendar date of "now" for pending shipments', () => {
    // 17/12 23:30 UTC is already Fri 18/12 in Madrid: Wed + Thu + Fri = 3.
    const result = analyzeShipmentEvents(
      [at(ADMISSION, '15/12/2026', '09:00:00')],
      new Date('2026-12-17T23:30:00Z')
    );
    expect(result).toMatchObject({
      eligibility: CLAIM_ELIGIBILITY.PENDING_NO_DELIVERY,
      businessDaysElapsed: 3,
    });
  });

  it('reports missing or invalid admission data', () => {
    expect(analyzeShipmentEvents([], NOW).eligibility).toBe(CLAIM_ELIGIBILITY.ERROR_MISSING_ADMISSION);
    const invalid = analyzeShipmentEvents(
      [at(ADMISSION, '99/12/2026', '09:00:00'), at(DELIVERED, '15/12/2026', '10:00:00')],
      NOW
    );
    expect(invalid.eligibility).toBe(CLAIM_ELIGIBILITY.ERROR_MISSING_ADMISSION);
    expect(invalid.milestone).toBeNull();
  });
});
