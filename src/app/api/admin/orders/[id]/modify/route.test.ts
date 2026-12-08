import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  transaction: vi.fn(),
  findOrder: vi.fn(),
  products: vi.fn(),
  stock: vi.fn(),
  updateOrder: vi.fn(),
  createModification: vi.fn(),
}));

vi.mock('@/lib/db', () => ({ db: { $transaction: mocks.transaction } }));
vi.mock('@/lib/admin-auth', () => ({ isAdminAuthenticated: () => true }));
vi.mock('@/lib/b2b/admin-auth', () => ({ getAdminActor: () => 'admin:test' }));
vi.mock('@/lib/observability/sentry', () => ({ captureServerError: vi.fn() }));

import { POST } from './route';

beforeEach(() => {
  vi.resetAllMocks();
  mocks.transaction.mockImplementation((fn) => fn({
    $queryRaw: vi.fn().mockResolvedValue([{ id: 'order' }]),
    order: { findUniqueOrThrow: mocks.findOrder, update: mocks.updateOrder },
    product: { findMany: mocks.products, updateMany: mocks.stock },
    orderModification: { create: mocks.createModification },
  }));
  mocks.findOrder.mockResolvedValue({
    paymentStatus: 'PAID', status: 'PROCESSING', shipmentId: 'shipment',
    loyaltyPurchase: null, loyaltyRedemption: null, loyaltyReward: null, partyParticipation: null,
    items: [{ id: 'old', name: 'Old', price: 10, quantity: 1 }],
    totalAmount: 12, stockReservedAt: new Date(), modifications: [],
  });
  mocks.stock.mockResolvedValue({ count: 1 });
});

describe('admin order modification endpoint', () => {
  it('allows an equal-total swap in a grouped shipment without changing its association', async () => {
    mocks.products.mockResolvedValue([
      { id: 'new', name: 'New', price: 10, discountPercentage: null, imageUrl: null, releaseDate: null },
    ]);
    const request = new NextRequest('http://localhost/api/admin/orders/order/modify', {
      method: 'POST',
      body: JSON.stringify({ items: [{ productId: 'new', quantity: 1 }] }),
    });

    const response = await POST(request, { params: Promise.resolve({ id: 'order' }) });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      previousTotal: 12, newTotal: 12, items: [expect.objectContaining({ id: 'new', quantity: 1 })],
    });
    expect(mocks.stock).toHaveBeenCalledTimes(2);
    expect(mocks.updateOrder).toHaveBeenCalledOnce();
    expect(mocks.updateOrder.mock.calls[0][0].data).not.toHaveProperty('shipmentId');
    expect(mocks.createModification).toHaveBeenCalledWith({
      data: expect.objectContaining({ orderId: 'order', actor: 'admin:test' }),
    });
  });

  it('rejects a changed grouped-order total based on the server price, ignoring a forged client price', async () => {
    mocks.products.mockResolvedValue([
      { id: 'new', name: 'New', price: 10.01, discountPercentage: null, imageUrl: null, releaseDate: null },
    ]);
    const request = new NextRequest('http://localhost/api/admin/orders/order/modify', {
      method: 'POST',
      body: JSON.stringify({ items: [{ productId: 'new', quantity: 1, price: 10 }] }),
    });

    const response = await POST(request, { params: Promise.resolve({ id: 'order' }) });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: expect.stringContaining('total original') });
    expect(mocks.stock).not.toHaveBeenCalled();
    expect(mocks.updateOrder).not.toHaveBeenCalled();
    expect(mocks.createModification).not.toHaveBeenCalled();
  });
});
