import { describe, expect, it } from 'vitest';
import {
  getModificationBlockReason,
  OrderModificationError,
  parseRequestedLines,
  planOrderModification,
  type CatalogProduct,
} from './modification';
import type { OrderItemSnapshot } from './items';

const paidOrder = {
  paymentStatus: 'PAID', status: 'PROCESSING', shipmentId: null,
  loyaltyPurchase: null, loyaltyRedemption: null, loyaltyReward: null, partyParticipation: null,
};

const preorderItem: OrderItemSnapshot = { id: 'pre', name: 'Pre', quantity: 2, price: 10, discountPercentage: 10 };
const liveItem: OrderItemSnapshot = { id: 'pre_live', name: 'Pre live', quantity: 1, price: 20 };
const stockProduct: CatalogProduct = {
  id: 'stock', name: 'Stock', price: 5, discountPercentage: null, imageUrl: null, releaseDate: null,
};

describe('getModificationBlockReason', () => {
  it.each([null, 'shipment'])('allows paid processing orders with shipmentId=%s and no loyalty/party links', (shipmentId) => {
    expect(getModificationBlockReason({ ...paidOrder, shipmentId })).toBeNull();
  });

  it.each([
    [{ paymentStatus: 'PENDING_PAYMENT' }],
    [{ status: 'SHIPPED' }],
    [{ loyaltyReward: { id: 'reward' } }],
    [{ partyParticipation: { id: 'party' } }],
  ])('blocks orders that do not meet the rules: %o', (override) => {
    expect(getModificationBlockReason({ ...paidOrder, ...override })).not.toBeNull();
  });
});

describe('parseRequestedLines', () => {
  it('rejects empty lists, invalid quantities, live lines, and duplicates', () => {
    for (const invalid of [
      [],
      [{ productId: 'stock', quantity: 0 }],
      [{ productId: 'stock', quantity: 1.5 }],
      [{ productId: 'pre_live', quantity: 1 }],
      [{ productId: 'stock', quantity: 1 }, { productId: 'stock', quantity: 2 }],
    ]) {
      expect(() => parseRequestedLines(invalid)).toThrow(OrderModificationError);
    }
  });
});

describe('planOrderModification', () => {
  it('swaps a pre-order line for a stock product and keeps the paid price of unchanged lines', () => {
    const plan = planOrderModification({
      items: [preorderItem, liveItem],
      totalAmount: 38 + 1.15,
      originalTotal: 39.15,
      requested: [{ productId: 'stock', quantity: 3 }],
      products: new Map([['stock', { ...stockProduct, price: 6 }]]),
    });

    expect(plan.newItems).toEqual([
      liveItem,
      expect.objectContaining({ id: 'stock', quantity: 3, price: 6 }),
    ]);
    expect(plan.newTotal).toBe(39.15);
    expect(plan.stockDeltas).toEqual(new Map([['pre', -2], ['stock', 3]]));
  });

  it.each([17.99, 18.01])('rejects totals below or above the original by one cent', (price) => {
    expect(() => planOrderModification({
      items: [preorderItem], totalAmount: 19.15, originalTotal: 19.15,
      requested: [{ productId: 'stock', quantity: 1 }],
      products: new Map([['stock', { ...stockProduct, price }]]),
    })).toThrow('debe coincidir con el total original');
  });

  it('uses the original total rather than a previously modified total', () => {
    const input = {
      items: [preorderItem], totalAmount: 20.15, originalTotal: 19.15,
      requested: [{ productId: 'stock', quantity: 1 }],
      products: new Map([['stock', { ...stockProduct, price: 17 }]]),
    };
    expect(planOrderModification(input).newTotal).toBe(19.15);
    expect(() => planOrderModification({
      ...input, products: new Map([['stock', { ...stockProduct, price: 18 }]]),
    })).toThrow('debe coincidir con el total original');
  });

  it('compares rounded totals while keeping the existing shipping amount', () => {
    const plan = planOrderModification({
      items: [{ id: 'old', name: 'Old', quantity: 3, price: 0.1 }],
      totalAmount: 1.45, originalTotal: 1.45,
      requested: [{ productId: 'stock', quantity: 1 }],
      products: new Map([['stock', { ...stockProduct, price: 0.3 }]]),
    });
    expect(plan.newTotal).toBe(1.45);
  });

  it('never moves stock for custom (non-catalog) lines', () => {
    const plan = planOrderModification({
      items: [{ id: 'custom_a', name: 'Carta', quantity: 2, price: 5 }],
      totalAmount: 10, originalTotal: 10,
      requested: [{ productId: 'custom_a', quantity: 1 }, { productId: 'stock', quantity: 1 }],
      products: new Map([['stock', stockProduct]]),
    });
    expect(plan.stockDeltas).toEqual(new Map([['stock', 1]]));
  });

  it('rejects an empty result and unknown products', () => {
    expect(() => planOrderModification({
      items: [preorderItem], totalAmount: 19.15, originalTotal: 19.15, requested: [], products: new Map(),
    })).toThrow('al menos un producto');
    expect(() => planOrderModification({
      items: [preorderItem], totalAmount: 19.15, originalTotal: 19.15, requested: [{ productId: 'missing', quantity: 1 }], products: new Map(),
    })).toThrow('ya no existe');
  });
});
