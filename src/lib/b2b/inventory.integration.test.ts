import { randomUUID } from 'node:crypto';
import type { B2bCustomer, Product } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { B2bProductVariant } from '@/types';
import { NextRequest, NextResponse } from 'next/server';

const url = process.env.B2B_TEST_DATABASE_URL;

describe.skipIf(!url)('B2B inventory on isolated PostgreSQL', () => {
  let db: typeof import('@/lib/db')['db'];
  let orders: typeof import('./orders');
  let customer: B2bCustomer;
  let product: Product;
  const productIds: string[] = [];
  const actor = `inventory-test:${randomUUID()}`;

  beforeAll(async () => {
    const target = new URL(url!);
    if (target.hostname !== '127.0.0.1' || target.pathname !== '/b2b_variants_test') {
      throw new Error('B2B_TEST_DATABASE_URL must target the isolated local b2b_variants_test database.');
    }
    process.env.DATABASE_URL = url;
    ({ db } = await import('@/lib/db'));
    orders = await import('./orders');
    await db.sequence.upsert({ where: { name: 'B2B_ORDER' }, create: { name: 'B2B_ORDER', value: 0 }, update: {} });
    customer = await db.b2bCustomer.create({
      data: {
        email: `${randomUUID()}@variants.example.test`, status: 'ACTIVE', companyName: 'Inventory test',
        vatNumber: 'B12345678', activity: 'ONLINE_STORE', shippingAddress: 'Test',
        contactName: 'Test', phone: '600000000',
      },
    });
  });

  beforeEach(async () => {
    product = await db.product.create({
      data: {
        name: 'Independent inventory', slug: `variants-${randomUUID()}`, description: 'Test',
        price: 150, b2bPrice: 121, b2bPriceNoShrink: 108.9, stock: 4, noShrinkStock: 2,
      },
    });
    productIds.push(product.id);
  });

  afterAll(async () => {
    if (!db) return;
    if (customer) {
      await db.b2bOrder.deleteMany({ where: { customerId: customer.id } });
      await db.b2bCustomer.delete({ where: { id: customer.id } });
    }
    await db.b2bInventoryMovement.deleteMany({ where: { productId: { in: productIds } } });
    await db.product.deleteMany({ where: { id: { in: productIds } } });
    await db.$disconnect();
  });

  const purchase = (variant: B2bProductVariant, quantity: number, idempotencyKey: string | null = null) =>
    orders.createB2bOrder({
      customer, lines: [{ productId: product.id, variant, quantity, discountPercent: 0 }],
      shippingCostCents: 0, notes: null, internalNotes: null, source: 'CUSTOMER',
      actor, idempotencyKey, initialStatus: 'PENDING', rejectOnUnpricedLines: true,
    });
  const stock = () => db.product.findUniqueOrThrow({
    where: { id: product.id }, select: { stock: true, noShrinkStock: true, price: true },
  });
  const jsonRequest = (path: string, body: unknown, cookie?: string, method = 'POST') =>
    new NextRequest(`http://localhost${path}`, {
      method, headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
      body: JSON.stringify(body),
    });

  it('purchasing 2 No Shrink leaves Sealed 4 and No Shrink 0, with frozen variant pricing', async () => {
    const result = await purchase('NO_SHRINK', 2);
    expect(await stock()).toMatchObject({ stock: 4, noShrinkStock: 0 });
    expect(result.pricing.items[0]).toMatchObject({ variant: 'NO_SHRINK', unitPriceEur: 90, quantity: 2, lineTotal: 180 });
    await db.product.update({ where: { id: product.id }, data: { b2bPriceNoShrink: 242, name: 'Changed' } });
    const historical = await orders.getCustomerB2bOrder(customer.id, result.order.id);
    expect(historical.items[0]).toMatchObject({ name: 'Independent inventory', variant: 'NO_SHRINK', unitPriceEur: 90 });
    expect((await stock()).price.toNumber()).toBe(150);
  });

  it('purchasing 3 Sealed leaves Sealed 1 and No Shrink 2', async () => {
    await purchase('SEALED', 3);
    expect(await stock()).toMatchObject({ stock: 1, noShrinkStock: 2 });
  });

  it('restoring either variant leaves the other pool untouched', async () => {
    const { changeB2bInventory } = await import('./inventory');
    await db.$transaction((tx) => changeB2bInventory(tx, [{ productId: product.id, variant: 'SEALED', quantity: 3 }], 'restore', actor, 'test-restock'));
    expect(await stock()).toMatchObject({ stock: 7, noShrinkStock: 2 });
    await db.$transaction((tx) => changeB2bInventory(tx, [{ productId: product.id, variant: 'NO_SHRINK', quantity: 5 }], 'restore', actor, 'test-restock'));
    expect(await stock()).toMatchObject({ stock: 7, noShrinkStock: 7 });
  });

  it('only one concurrent buyer gets the final unit of a variant', async () => {
    await db.product.update({ where: { id: product.id }, data: { noShrinkStock: 1 } });
    const results = await Promise.allSettled([purchase('NO_SHRINK', 1), purchase('NO_SHRINK', 1)]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
    expect(await stock()).toMatchObject({ stock: 4, noShrinkStock: 0 });
  });

  it('both variants can be purchased concurrently without taking each other stock', async () => {
    const results = await Promise.allSettled([purchase('SEALED', 4), purchase('NO_SHRINK', 2)]);
    expect(results.every((r) => r.status === 'fulfilled')).toBe(true);
    expect(await stock()).toMatchObject({ stock: 0, noShrinkStock: 0 });
  });

  it('rolls back the entire mixed order when a variant has insufficient stock', async () => {
    await expect(orders.createB2bOrder({
      customer, lines: [
        { productId: product.id, variant: 'SEALED', quantity: 1, discountPercent: 0 },
        { productId: product.id, variant: 'NO_SHRINK', quantity: 3, discountPercent: 0 },
      ], shippingCostCents: 0, notes: null, internalNotes: null, source: 'CUSTOMER',
      actor, idempotencyKey: null, initialStatus: 'PENDING', rejectOnUnpricedLines: true,
    })).rejects.toThrow();
    expect(await stock()).toMatchObject({ stock: 4, noShrinkStock: 2 });
  });

  it('database constraints forbid negative inventory in either physical pool', async () => {
    await expect(db.product.update({ where: { id: product.id }, data: { stock: -1 } })).rejects.toThrow();
    await expect(db.product.update({ where: { id: product.id }, data: { noShrinkStock: -1 } })).rejects.toThrow();
    expect(await stock()).toMatchObject({ stock: 4, noShrinkStock: 2 });
  });

  it('cancelling releases only the purchased variant exactly once', async () => {
    const { order } = await purchase('NO_SHRINK', 2);
    const cancel = () => orders.cancelB2bOrder({ orderId: order.id, actor, by: 'customer', reason: null, customerId: customer.id });
    const results = await Promise.allSettled([cancel(), cancel()]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await stock()).toMatchObject({ stock: 4, noShrinkStock: 2 });
  });

  it('never restores stock for legacy orders that did not debit it', async () => {
    const { order } = await purchase('SEALED', 1);
    await db.b2bOrder.update({ where: { id: order.id }, data: { inventoryDebited: false } });
    await orders.cancelB2bOrder({ orderId: order.id, actor, by: 'admin', reason: null });
    expect(await stock()).toMatchObject({ stock: 3, noShrinkStock: 2 });
  });

  it('editing variants restores the old pool and debits the new pool in one transaction', async () => {
    const { order } = await purchase('NO_SHRINK', 2);
    await orders.modifyB2bOrder({
      orderId: order.id, actor, rawItems: [{ productId: product.id, variant: 'SEALED', quantity: 3 }],
      rawShippingCost: 0,
    });
    expect(await stock()).toMatchObject({ stock: 1, noShrinkStock: 2 });
  });

  it('adds in-stock and pre-order products to an existing order and reloads the admin detail', async () => {
    const { order } = await purchase('SEALED', 1);
    const incoming = await db.product.create({
      data: { name: 'Incoming', slug: `incoming-${randomUUID()}`, description: 'Test', price: 50, b2bPrice: 60.5, stock: 0 },
    });
    productIds.push(incoming.id);
    await orders.modifyB2bOrder({
      orderId: order.id, actor, rawShippingCost: 0,
      rawItems: [
        { productId: product.id, variant: 'SEALED', quantity: 2, discountPercent: 0, preorder: false },
        { productId: product.id, variant: 'NO_SHRINK', quantity: 1, discountPercent: 0, preorder: false },
        { productId: incoming.id, variant: 'SEALED', quantity: 6, discountPercent: 0, preorder: true },
      ],
    });
    expect(await stock()).toMatchObject({ stock: 2, noShrinkStock: 1 });
    expect((await db.product.findUniqueOrThrow({ where: { id: incoming.id } })).stock).toBe(0);
    const detail = await orders.getAdminB2bOrderDetail(order.id);
    expect(detail.items.find((i) => i.productId === incoming.id)).toMatchObject({ quantity: 6, preorder: true });

    await orders.cancelB2bOrder({ orderId: order.id, actor, by: 'admin', reason: null });
    expect(await stock()).toMatchObject({ stock: 4, noShrinkStock: 2 });
    expect((await db.product.findUniqueOrThrow({ where: { id: incoming.id } })).stock).toBe(0);
  });

  it('a failed edit leaves the previous snapshot and inventory intact', async () => {
    const { order } = await purchase('NO_SHRINK', 2);
    await expect(orders.modifyB2bOrder({
      orderId: order.id, actor, rawItems: [{ productId: product.id, variant: 'SEALED', quantity: 5 }],
      rawShippingCost: 0,
    })).rejects.toThrow();
    expect(await stock()).toMatchObject({ stock: 4, noShrinkStock: 0 });
    expect((await orders.getCustomerB2bOrder(customer.id, order.id)).items[0].variant).toBe('NO_SHRINK');
  });

  it('idempotent concurrent submissions create one order and debit once', async () => {
    const key = randomUUID();
    const results = await Promise.all([purchase('SEALED', 1, key), purchase('SEALED', 1, key)]);
    expect(results[0].order.id).toBe(results[1].order.id);
    expect(await stock()).toMatchObject({ stock: 3, noShrinkStock: 2 });
  });

  it('retries of the same order remain idempotent even when it consumes all stock', async () => {
    const key = randomUUID();
    const results = await Promise.all([purchase('NO_SHRINK', 2, key), purchase('NO_SHRINK', 2, key)]);
    expect(results[0].order.id).toBe(results[1].order.id);
    expect(await stock()).toMatchObject({ stock: 4, noShrinkStock: 0 });
  });

  it('authenticates variant price/cart APIs and rejects quantities beyond the selected stock', async () => {
    const { GET } = await import('@/app/api/b2b/prices/route');
    const { POST } = await import('@/app/api/b2b/cart/route');
    const { createB2bSession } = await import('./session');
    const path = `/api/b2b/prices?ids=${product.id}`;
    expect((await GET(new NextRequest(`http://localhost${path}`))).status).toBe(401);
    expect((await POST(jsonRequest('/api/b2b/cart', { items: [] }))).status).toBe(401);
    const token = await createB2bSession(customer.id, new NextResponse());
    const cookie = `b2b_session=${token}`;
    const response = await GET(new NextRequest(`http://localhost${path}`, { headers: { Cookie: cookie } }));
    expect((await response.json()).prices[product.id]).toEqual({
      b2bPrice: 100, b2bPriceNoShrink: 90, stock: 4, noShrinkStock: 2,
    });
    const quote = (quantity: number) => POST(jsonRequest('/api/b2b/cart', {
      items: [{ productId: product.id, variant: 'NO_SHRINK', quantity, price: 0.01 }],
    }, cookie));
    expect((await quote(3)).status).toBe(409);
    const valid = await quote(2);
    expect(valid.status).toBe(200);
    expect((await valid.json()).items[0]).toMatchObject({ variant: 'NO_SHRINK', unitPriceEur: 90, stock: 2 });
    expect(await stock()).toMatchObject({ stock: 4, noShrinkStock: 2 });
  });

  it('admin restocks and audits each pool independently, rejecting invalid adjustments', async () => {
    const { PATCH } = await import('@/app/api/admin/products/[id]/stock/route');
    const adjust = (variant: B2bProductVariant, quantity: number) => PATCH(
      jsonRequest(`/api/admin/products/${product.id}/stock`, { variant, stock: quantity }, 'tcg_admin_auth=isolated-test', 'PATCH'),
      { params: Promise.resolve({ id: product.id }) },
    );
    expect((await adjust('NO_SHRINK', 7)).status).toBe(200);
    expect(await stock()).toMatchObject({ stock: 4, noShrinkStock: 7 });
    expect((await adjust('SEALED', 6)).status).toBe(200);
    expect(await stock()).toMatchObject({ stock: 6, noShrinkStock: 7 });
    expect((await adjust('NO_SHRINK', -1)).status).toBe(400);
    expect((await adjust('SEALED', 1.5)).status).toBe(400);
    const movements = await db.b2bInventoryMovement.findMany({ where: { productId: product.id } });
    expect(movements.map((m) => [m.variant, m.delta])).toEqual([['NO_SHRINK', 5], ['SEALED', 2]]);
  });

  it('does not audit another pool changed by a concurrent admin adjustment', async () => {
    const { auditInventoryAdjustment } = await import('./inventory');
    await db.$transaction((tx) => auditInventoryAdjustment(
      tx, product.id, { stock: 4, noShrinkStock: 2 }, { stock: 6, noShrinkStock: 7 }, actor, ['NO_SHRINK'],
    ));
    const movements = await db.b2bInventoryMovement.findMany({ where: { productId: product.id } });
    expect(movements.map((m) => [m.variant, m.delta])).toEqual([['NO_SHRINK', 5]]);
  });

  it('public serialization and retail pricing never expose or accept No Shrink', async () => {
    const { publicProductSelect, serializePublicProduct } = await import('@/lib/products/serialization');
    const { priceOrderItems } = await import('@/lib/orders/pricing');
    const publicProduct = serializePublicProduct(await db.product.findUniqueOrThrow({ where: { id: product.id }, select: publicProductSelect }));
    expect(publicProduct).not.toHaveProperty('b2bPriceNoShrink');
    expect(publicProduct).not.toHaveProperty('noShrinkStock');
    expect(publicProduct).toMatchObject({ price: 150, stock: 4, b2bPrice: null });
    const retailLine = { id: product.id, name: product.name, quantity: 1, price: 0.01 };
    const forged = { ...retailLine, variant: 'NO_SHRINK' };
    expect((await priceOrderItems([forged])).ok).toBe(false);
    expect(await priceOrderItems([retailLine])).toMatchObject({ ok: true, items: [{ price: 150 }] });
    expect(await stock()).toMatchObject({ stock: 4, noShrinkStock: 2 });
  });
});
