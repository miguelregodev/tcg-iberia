import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ findMany: vi.fn() }));
vi.mock('@/lib/db', () => ({ db: { order: { findMany: mocks.findMany } } }));
vi.mock('@/lib/admin-auth', () => ({ isAdminAuthenticated: () => true }));
vi.mock('@/lib/observability/sentry', () => ({ captureServerError: vi.fn() }));

import { GET } from './route';

function trackedOrder(id: string, trackingNumber: string | null, shipmentId: string | null = null) {
  return {
    id,
    orderNumber: `ORD-${id}`,
    trackingNumber,
    shipmentId,
    createdAt: new Date('2026-12-20T12:00:00Z'),
    shippedAt: null,
    status: 'SHIPPED',
    shippingProvider: 'CORREOS',
  };
}

function request(query = '') {
  return new NextRequest(`http://localhost/api/admin/shipments${query}`);
}

beforeEach(() => vi.resetAllMocks());

describe('admin shipments listing', () => {
  it('groups matching tracking numbers independently of shipment IDs', async () => {
    mocks.findMany.mockResolvedValue([
      trackedOrder('first', 'CORREOS1', 'shipment-1'),
      trackedOrder('different', 'CORREOS2', 'shipment-1'),
      trackedOrder('second', ' correos1 ', 'shipment-2'),
      trackedOrder('third', 'CORREOS1'),
      trackedOrder('untracked', null),
    ]);

    const response = await GET(request());

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      total: 2,
      shipments: [
        {
          trackingNumber: 'CORREOS1',
          orders: [
            { id: 'first', orderNumber: 'ORD-first' },
            { id: 'second', orderNumber: 'ORD-second' },
            { id: 'third', orderNumber: 'ORD-third' },
          ],
        },
        { trackingNumber: 'CORREOS2', orders: [{ id: 'different' }] },
      ],
    });
  });

  it('paginates tracking groups without splitting their orders', async () => {
    mocks.findMany.mockResolvedValue([
      ...Array.from({ length: 26 }, (_, index) => trackedOrder(`order-${index}`, `CORREOS-${index}`)),
      trackedOrder('sibling', 'CORREOS-0'),
    ]);

    const [first, second] = await Promise.all([GET(request()), GET(request('?page=2'))]);
    const firstPage = await first.json();
    expect(firstPage.shipments).toHaveLength(25);
    expect(firstPage).toMatchObject({ total: 26, totalPages: 2 });
    expect(firstPage.shipments[0].orders).toMatchObject([{ id: 'order-0' }, { id: 'sibling' }]);
    expect(await second.json()).toMatchObject({
      shipments: [{ trackingNumber: 'CORREOS-25', orders: [{ id: 'order-25' }] }],
    });
  });

  it.each([
    ['?orderNumber=older', 'shipments'],
    ['?orderNumber=older&from=2026-12-01&to=2026-12-20', 'candidates'],
  ])('keeps every order on the matching tracking number for %s', async (query, key) => {
    mocks.findMany.mockResolvedValue([
      trackedOrder('newer', 'CORREOS1'),
      trackedOrder('older', 'CORREOS1'),
      trackedOrder('unrelated', 'CORREOS2'),
    ]);

    const response = await GET(request(query));

    expect(await response.json()).toMatchObject({
      [key]: [{ trackingNumber: 'CORREOS1', orders: [{ id: 'newer' }, { id: 'older' }] }],
    });
  });
});
