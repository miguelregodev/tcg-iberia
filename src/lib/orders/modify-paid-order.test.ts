import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  transaction: vi.fn(),
  lock: vi.fn(),
  findOrder: vi.fn(),
  products: vi.fn(),
  stock: vi.fn(),
  updateOrder: vi.fn(),
  createModification: vi.fn(),
  dispatchStockAlerts: vi.fn(),
}));

vi.mock('@/lib/db', () => ({ db: { $transaction: mocks.transaction } }));
vi.mock('@/lib/b2b/stock-alerts', () => ({ dispatchB2bStockAlerts: mocks.dispatchStockAlerts }));

import { modifyPaidOrder } from './modify-paid-order';

beforeEach(() => {
  vi.resetAllMocks();
  mocks.transaction.mockImplementation((fn) => fn({
    $queryRaw: mocks.lock,
    order: { findUniqueOrThrow: mocks.findOrder, update: mocks.updateOrder },
    product: { findMany: mocks.products, updateMany: mocks.stock },
    orderModification: { create: mocks.createModification },
  }));
  mocks.lock.mockResolvedValue([{ id: 'order' }]);
  mocks.findOrder.mockResolvedValue({
    paymentStatus: 'PAID', status: 'PROCESSING', shipmentId: null,
    loyaltyPurchase: null, loyaltyRedemption: null, loyaltyReward: null, partyParticipation: null,
    items: [{ id: 'old', name: 'Old', price: 10, quantity: 1 }],
    totalAmount: 12, stockReservedAt: new Date(), modifications: [],
  });
  mocks.products.mockResolvedValue([
    { id: 'new', name: 'New', price: 10, discountPercentage: null, imageUrl: null, releaseDate: null },
  ]);
  mocks.stock.mockResolvedValue({ count: 1 });
});

describe('modifyPaidOrder total validation', () => {
  it('rejects an unequal total before updating stock or creating history', async () => {
    mocks.products.mockResolvedValue([
      { id: 'new', name: 'New', price: 10.01, discountPercentage: null, imageUrl: null, releaseDate: null },
    ]);

    await expect(modifyPaidOrder('order', [{ productId: 'new', quantity: 1 }], 'admin:test'))
      .rejects.toThrow('debe coincidir con el total original');
    expect(mocks.stock).not.toHaveBeenCalled();
    expect(mocks.updateOrder).not.toHaveBeenCalled();
    expect(mocks.createModification).not.toHaveBeenCalled();
    expect(mocks.dispatchStockAlerts).not.toHaveBeenCalled();
  });

  it('allows an equal-total swap and records the modification', async () => {
    await modifyPaidOrder('order', [{ productId: 'new', quantity: 1 }], 'admin:test');
    expect(mocks.stock).toHaveBeenCalledTimes(2);
    expect(mocks.updateOrder).toHaveBeenCalledOnce();
    expect(mocks.createModification).toHaveBeenCalledOnce();
    expect(mocks.dispatchStockAlerts.mock.calls).toEqual([['old']]);
  });

  it('uses the earliest historical total instead of an already modified total', async () => {
    mocks.findOrder.mockResolvedValue({
      paymentStatus: 'PAID', status: 'PROCESSING', shipmentId: null,
      loyaltyPurchase: null, loyaltyRedemption: null, loyaltyReward: null, partyParticipation: null,
      items: [{ id: 'old', name: 'Old', price: 10, quantity: 1 }],
      totalAmount: 12, stockReservedAt: new Date(), modifications: [{ previousTotal: 13 }],
    });
    await expect(modifyPaidOrder('order', [{ productId: 'new', quantity: 1 }], 'admin:test'))
      .rejects.toThrow('debe coincidir con el total original');
    expect(mocks.stock).not.toHaveBeenCalled();
    expect(mocks.findOrder).toHaveBeenCalledWith(expect.objectContaining({
      select: expect.objectContaining({
        modifications: expect.objectContaining({ orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 1 }),
      }),
    }));

    mocks.products.mockResolvedValue([
      { id: 'new', name: 'New', price: 11, discountPercentage: null, imageUrl: null, releaseDate: null },
    ]);
    const result = await modifyPaidOrder('order', [{ productId: 'new', quantity: 1 }], 'admin:test');
    expect(result.newTotal).toBe(13);
  });
});
