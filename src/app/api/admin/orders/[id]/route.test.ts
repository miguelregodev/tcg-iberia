import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ findOrder: vi.fn() }));
vi.mock('@/lib/db', () => ({ db: { order: { findUnique: mocks.findOrder } } }));
vi.mock('@/lib/admin-auth', () => ({ isAdminAuthenticated: () => true }));
vi.mock('@/lib/observability/sentry', () => ({ captureServerError: vi.fn() }));

import { GET } from './route';

const request = new NextRequest('http://localhost/api/admin/orders/order');
const context = { params: Promise.resolve({ id: 'order' }) };
const order = {
  totalAmount: 12, paymentAmount: 13, paymentStatus: 'PAID', status: 'PROCESSING',
  shipmentId: null, shipment: null, partyParticipation: null,
  loyaltyPurchase: null, loyaltyRedemption: null, loyaltyReward: null,
};

beforeEach(() => vi.resetAllMocks());

describe('admin order original total', () => {
  it('allows editing a paid processing order already included in a grouped shipment', async () => {
    mocks.findOrder.mockResolvedValue({
      ...order,
      shipmentId: 'shipment',
      shipment: { shipmentNumber: 'SHIP-1', paymentStatus: 'PAID', shippingCost: 2, merchandiseTotal: 12, orders: [] },
      modifications: [],
    });
    const response = await GET(request, context);
    expect(await response.json()).toMatchObject({
      modificationBlockReason: null,
      shipmentId: 'shipment',
      shipment: { shipmentNumber: 'SHIP-1', shippingCost: 2, merchandiseTotal: 12 },
    });
  });

  it('uses the current total when there is no modification history', async () => {
    mocks.findOrder.mockResolvedValue({ ...order, modifications: [] });
    const response = await GET(request, context);
    expect(await response.json()).toMatchObject({ totalAmount: 12, originalTotal: 12 });
  });

  it('uses the earliest historical total when the order was modified', async () => {
    mocks.findOrder.mockResolvedValue({
      ...order,
      modifications: [
        { id: 'second', previousTotal: 11, newTotal: 12 },
        { id: 'first', previousTotal: 13, newTotal: 11 },
      ],
    });
    const response = await GET(request, context);
    expect(await response.json()).toMatchObject({ totalAmount: 12, originalTotal: 13 });
    expect(mocks.findOrder).toHaveBeenCalledWith(expect.objectContaining({
      select: expect.objectContaining({
        modifications: expect.objectContaining({ orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] }),
      }),
    }));
  });
});
