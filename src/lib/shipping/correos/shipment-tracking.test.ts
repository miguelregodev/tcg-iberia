import { afterEach, describe, expect, it, vi } from 'vitest';
import deliveredFixture from './__fixtures__/envio_entregado.json';
import enEntregaFixture from './__fixtures__/envio_en_entrega.json';

vi.mock('@/lib/db', () => ({ db: {} }));

import type { CorreosTrackingEvent } from './delay-analysis';
import {
  buildShipmentTimeline,
  clearShipmentTrackingCache,
  getCorreosShipmentTracking,
} from './shipment-tracking';

const eventsOf = (fixture: { shipment: Array<{ events: unknown[] }> }) =>
  fixture.shipment[0].events as CorreosTrackingEvent[];
const checkedAt = new Date('2026-12-19T12:00:00Z');
const noSleep = () => Promise.resolve();

afterEach(() => {
  vi.unstubAllGlobals();
  clearShipmentTrackingCache();
});

describe('buildShipmentTimeline', () => {
  it('uses the effective delivery (not the attempt) and lists events newest first', () => {
    const timeline = buildShipmentTimeline(eventsOf(deliveredFixture), checkedAt);
    if (!timeline.ok) throw new Error('expected ok');
    expect(timeline.admissionLocal).toBe('2026-12-14T11:03:34');
    expect(timeline.deliveredLocal).toBe('2026-12-16T15:11:57');
    expect(timeline.events[0]).toMatchObject({ milestone: 'DELIVERED', local: '2026-12-16T15:11:57' });
    const locals = timeline.events.map((e) => e.local!);
    expect([...locals].sort().reverse()).toEqual(locals);
    // Claim rule uses the first attempt (Tue 15/12): 1 business day, not the delivery date.
    expect(timeline).toMatchObject({ eligibility: 'NO', businessDaysElapsed: 1 });
  });

  it('exposes only the real pre-registration event date, never another event', () => {
    const events = eventsOf(deliveredFixture);
    const timeline = buildShipmentTimeline(events, checkedAt);
    expect(timeline).toMatchObject({ ok: true, preRegisterLocal: '2026-12-11T00:38:26' });
    if (timeline.ok) expect(timeline.events.at(-1)).toMatchObject({ isPreRegister: true });

    const withoutPreRegister = buildShipmentTimeline(
      events.filter((e) => e.summaryText !== 'Prerregistrado'),
      checkedAt
    );
    expect(withoutPreRegister).toMatchObject({ ok: true, preRegisterLocal: null });
  });

  it('leaves the delivery date empty when only a postal mailbox event exists', () => {
    const timeline = buildShipmentTimeline(eventsOf(enEntregaFixture), checkedAt);
    expect(timeline).toMatchObject({
      ok: true,
      admissionLocal: '2026-12-11T09:07:23',
      deliveredLocal: null,
      postalMailboxLocal: '2026-12-18T11:42:33',
      eligibility: 'YES',
      businessDaysElapsed: 5,
    });
  });
});

describe('getCorreosShipmentTracking', () => {
  it('caches successful lookups and bypasses the cache on refresh', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(deliveredFixture), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const options = { clientOptions: { sleep: noSleep } };

    await getCorreosShipmentTracking(['PKDKMH0200003750124403G'], options);
    await getCorreosShipmentTracking(['pkdkmh0200003750124403g'], options);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const refreshed = await getCorreosShipmentTracking(['PKDKMH0200003750124403G'], { ...options, refresh: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(refreshed.PKDKMH0200003750124403G).toMatchObject({ ok: true, deliveredLocal: '2026-12-16T15:11:57' });
  });

  it('reports failures per shipment without caching them', async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    const options = { clientOptions: { sleep: noSleep } };

    const first = await getCorreosShipmentTracking(['PKMISSING01'], options);
    expect(first.PKMISSING01).toMatchObject({ ok: false });
    await getCorreosShipmentTracking(['PKMISSING01'], options);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
