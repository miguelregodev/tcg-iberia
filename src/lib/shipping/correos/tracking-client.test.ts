import { describe, expect, it, vi } from 'vitest';
import deliveredFixture from './__fixtures__/envio_entregado.json';
import { fetchCorreosTracking, parseCorreosTrackingResponse } from './tracking-client';

const TRACKING = 'PKDKMH0200003750124403G';
const noSleep = () => Promise.resolve();
const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('fetchCorreosTracking', () => {
  it('returns parsed events from a successful response', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(deliveredFixture));
    const result = await fetchCorreosTracking(TRACKING, { fetchImpl, sleep: noSleep });
    expect(result.ok && result.events).toHaveLength(12);
    expect(fetchImpl.mock.calls[0][0]).toBe(
      `https://api1.correos.es/digital-services/searchengines/api/v1/envios?text=${TRACKING}&language=ES`
    );
  });

  it('treats 204 No Content as an unknown shipment without retrying', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    const result = await fetchCorreosTracking(TRACKING, { fetchImpl, sleep: noSleep });
    expect(result).toEqual({ ok: false, error: 'Shipment not found in Correos.' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('retries transient failures and timeouts, then succeeds', async () => {
    const timeout = Object.assign(new Error('timeout'), { name: 'TimeoutError' });
    const fetchImpl = vi
      .fn()
      .mockRejectedValueOnce(timeout)
      .mockResolvedValueOnce(new Response('busy', { status: 503 }))
      .mockResolvedValueOnce(jsonResponse(deliveredFixture));
    const result = await fetchCorreosTracking(TRACKING, { fetchImpl, sleep: noSleep });
    expect(result.ok).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it('gives up after the maximum attempts', async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new TypeError('fetch failed'));
    const result = await fetchCorreosTracking(TRACKING, { fetchImpl, sleep: noSleep, maxAttempts: 2 });
    expect(result).toEqual({ ok: false, error: 'Network error contacting Correos.' });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});

describe('parseCorreosTrackingResponse', () => {
  it('handles invalid bodies, empty shipments and Correos-level errors', () => {
    expect(parseCorreosTrackingResponse('nope', TRACKING).ok).toBe(false);
    expect(parseCorreosTrackingResponse({ shipment: [] }, TRACKING)).toEqual({
      ok: false,
      error: 'Shipment not found in Correos.',
    });
    expect(
      parseCorreosTrackingResponse(
        { shipment: [{ shipmentCode: TRACKING, error: { errorCode: '1', errorDesc: 'No existe' } }] },
        TRACKING
      )
    ).toEqual({ ok: false, error: 'Correos error 1: No existe' });
  });

  it('tolerates missing event arrays and selects the matching shipment', () => {
    const result = parseCorreosTrackingResponse(
      { shipment: [{ shipmentCode: 'OTHER', events: [{ summaryText: 'x' }] }, { shipmentCode: TRACKING }] },
      TRACKING.toLowerCase()
    );
    expect(result).toEqual({ ok: true, shipmentCode: TRACKING, events: [], associatedTrackingNumber: null });
  });
});
