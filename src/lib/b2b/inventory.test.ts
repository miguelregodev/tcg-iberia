import { describe, expect, it, vi } from 'vitest';
import type { Prisma } from '@prisma/client';
import { changeB2bInventory } from './inventory';
import { readCustomerOrderItems } from './snapshots';

function mockTx() {
  const updateMany = vi.fn().mockResolvedValue({ count: 1 });
  const create = vi.fn().mockResolvedValue({});
  const tx = { product: { updateMany }, b2bInventoryMovement: { create } } as unknown as Prisma.TransactionClient;
  return { tx, updateMany, create };
}

describe('changeB2bInventory pre-order lines', () => {
  it.each(['debit', 'restore'] as const)('never touches stock for pre-order lines on %s', async (direction) => {
    const { tx, updateMany, create } = mockTx();
    await changeB2bInventory(
      tx,
      [
        { productId: 'stocked', quantity: 2 },
        { productId: 'incoming', quantity: 10, preorder: true },
      ],
      direction,
      'admin:test',
      'order-1'
    );
    expect(updateMany).toHaveBeenCalledTimes(1);
    expect(updateMany.mock.calls[0][0].where.id).toBe('stocked');
    expect(create).toHaveBeenCalledTimes(1);
  });
});

describe('readCustomerOrderItems', () => {
  it('hides the admin-only pre-order flag from customer projections', () => {
    const items = readCustomerOrderItems([{ productId: 'p1', name: 'Box', quantity: 1, unitPriceEur: 10, lineTotal: 10, preorder: true }]);
    expect(items[0]).not.toHaveProperty('preorder');
  });
});
