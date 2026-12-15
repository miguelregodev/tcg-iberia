import { describe, expect, it, vi } from 'vitest';
import type { Prisma } from '@prisma/client';
import { changeB2bInventory, reconcileB2bInventory } from './inventory';
import { readCustomerOrderItems } from './snapshots';

function mockTx() {
  const updateMany = vi.fn().mockResolvedValue({ count: 1 });
  const createMany = vi.fn().mockResolvedValue({ count: 1 });
  const tx = { product: { updateMany }, b2bInventoryMovement: { createMany } } as unknown as Prisma.TransactionClient;
  return { tx, updateMany, createMany };
}

describe('changeB2bInventory pre-order lines', () => {
  it.each(['debit', 'restore'] as const)('never touches stock for pre-order lines on %s', async (direction) => {
    const { tx, updateMany, createMany } = mockTx();
    await changeB2bInventory(
      tx,
      [
        { productId: 'stocked', quantity: 2 },
        { productId: 'incoming', quantity: 10, preorder: true },
        { productId: '', quantity: 3, custom: true },
      ],
      direction,
      'admin:test',
      'order-1'
    );
    expect(updateMany).toHaveBeenCalledTimes(1);
    expect(updateMany.mock.calls[0][0].where.id).toBe('stocked');
    expect(createMany.mock.calls[0][0].data).toHaveLength(1);
  });
});

describe('reconcileB2bInventory', () => {
  it('only touches variants whose stocked quantity changed when editing an order', async () => {
    const { tx, updateMany, createMany } = mockTx();
    const unchanged = Array.from({ length: 20 }, (_, i) => ({ productId: `p${i}`, quantity: 3 }));
    await reconcileB2bInventory(
      tx,
      [...unchanged, { productId: 'reduced', quantity: 5 }, { productId: '', quantity: 3, custom: true }],
      [...unchanged, { productId: 'reduced', quantity: 2 }, { productId: 'added', quantity: 4 }, { productId: 'incoming', quantity: 9, preorder: true }, { productId: '', quantity: 7, custom: true }],
      'admin:test',
      'order-1'
    );
    expect(updateMany.mock.calls.map(([args]) => [args.where.id, args.data])).toEqual([
      ['added', { stock: { decrement: 4 } }],
      ['reduced', { stock: { increment: 3 } }],
    ]);
    expect(updateMany.mock.calls[0][0].where).toMatchObject({ visible: true, stock: { gte: 4 } });
    expect(createMany).toHaveBeenCalledTimes(1);
    expect(createMany.mock.calls[0][0].data.map((m: { reason: string; delta: number }) => [m.reason, m.delta])).toEqual([
      ['ORDER', -4],
      ['ORDER_RELEASE', 3],
    ]);
  });
});

describe('readCustomerOrderItems', () => {
  it('hides the admin-only pre-order flag from customer projections', () => {
    const items = readCustomerOrderItems([{ productId: 'p1', name: 'Box', quantity: 1, unitPriceEur: 10, lineTotal: 10, preorder: true }]);
    expect(items[0]).not.toHaveProperty('preorder');
  });
});
