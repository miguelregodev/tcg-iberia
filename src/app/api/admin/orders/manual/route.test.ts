import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  admin: vi.fn(),
  transaction: vi.fn(),
  user: vi.fn(),
  products: vi.fn(),
  stock: vi.fn(),
  sequence: vi.fn(),
  create: vi.fn(),
  capture: vi.fn(),
}));

vi.mock('@/lib/admin-auth', () => ({ isAdminAuthenticated: mocks.admin }));
vi.mock('@/lib/observability/sentry', () => ({ captureServerError: mocks.capture }));
vi.mock('@/lib/db', () => ({ db: { $transaction: mocks.transaction } }));

import { POST } from './route';

const body = {
  userId: 'customer', fullName: 'Cliente', phone: '123456789',
  shippingAddress: 'Calle 1', shippingPostalCode: '28001', shippingCity: 'Madrid',
  shippingLocality: 'Madrid', shippingProvince: 'Madrid',
  paid: false, shippingCost: 1.15,
  items: [{ productId: 'product', quantity: 2 }],
};
const request = (data: unknown = body) => new NextRequest('http://localhost/api/admin/orders/manual', {
  method: 'POST', body: JSON.stringify(data),
});

beforeEach(() => {
  vi.resetAllMocks();
  mocks.admin.mockReturnValue(true);
  mocks.transaction.mockImplementation((fn) => fn({
    user: { findUnique: mocks.user },
    product: { findMany: mocks.products, updateMany: mocks.stock },
    sequence: { upsert: mocks.sequence },
    order: { create: mocks.create },
  }));
  mocks.user.mockResolvedValue({ id: 'customer', email: 'customer@example.test' });
  mocks.products.mockResolvedValue([{ id: 'product', name: 'Cards', price: 10, discountPercentage: 10, imageUrl: null, releaseDate: null }]);
  mocks.stock.mockResolvedValue({ count: 1 });
  mocks.sequence.mockResolvedValue({ value: 8 });
  mocks.create.mockResolvedValue({ id: 'order', orderNumber: 'TCG-20261201-000008' });
});

describe('manual retail orders', () => {
  it('requires an authenticated administrator', async () => {
    mocks.admin.mockReturnValue(false);
    expect((await POST(request())).status).toBe(401);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it.each([false, true])('reserves stock and creates a paid=%s order using server prices', async (paid) => {
    const response = await POST(request({ ...body, paid, email: 'forged@example.test', items: [{ ...body.items[0], price: 0 }] }));
    expect(response.status).toBe(201);
    expect(mocks.stock).toHaveBeenCalledWith({
      where: { id: 'product', stock: { gte: 2 } }, data: { stock: { decrement: 2 } },
    });
    const data = mocks.create.mock.calls[0][0].data;
    expect(data).toMatchObject({
      userId: 'customer', email: 'customer@example.test', paymentProvider: 'manual',
      paymentStatus: paid ? 'PAID' : 'PENDING_PAYMENT',
      items: [expect.objectContaining({ id: 'product', quantity: 2, price: 10, discountPercentage: 10 })],
    });
    expect(Number(data.totalAmount)).toBe(19.15);
    expect(data.stockReservedAt).toBeInstanceOf(Date);
    expect(data.paymentPaidAt).toEqual(paid ? data.stockReservedAt : null);
  });

  it('prices apertura en directo lines with the live price under the _live id, deducting base stock', async () => {
    mocks.products.mockResolvedValue([{ id: 'product', name: 'Cards', price: 10, liveOpeningPrice: 14, discountPercentage: null, imageUrl: null, releaseDate: null }]);
    const response = await POST(request({ ...body, items: [{ productId: 'product', variant: 'LIVE_OPENING', quantity: 1 }] }));
    expect(response.status).toBe(201);
    expect(mocks.stock).toHaveBeenCalledWith({
      where: { id: 'product', stock: { gte: 1 } }, data: { stock: { decrement: 1 } },
    });
    expect(mocks.create.mock.calls[0][0].data.items).toEqual([expect.objectContaining({ id: 'product_live', price: 14, quantity: 1 })]);
  });

  it('rejects apertura en directo for products without a live price, unknown variants, and _live ids', async () => {
    for (const invalid of [
      { ...body, items: [{ productId: 'product', variant: 'LIVE_OPENING', quantity: 1 }] },
      { ...body, items: [{ productId: 'product', variant: 'NO_SHRINK', quantity: 1 }] },
      { ...body, items: [{ productId: 'product_live', quantity: 1 }] },
    ]) {
      expect((await POST(request(invalid))).status).toBe(400);
    }
    expect(mocks.stock).not.toHaveBeenCalled();
  });

  it('creates grouped orders with custom (non-catalog) lines without shipping cost or stock changes', async () => {
    const response = await POST(request({
      ...body, shippingCost: undefined, groupedShipping: true,
      items: [{ custom: true, name: ' Carta suelta ', price: 7.5, quantity: 2 }],
    }));
    expect(response.status).toBe(201);
    expect(mocks.products).not.toHaveBeenCalled();
    expect(mocks.stock).not.toHaveBeenCalled();
    const data = mocks.create.mock.calls[0][0].data;
    expect(data.shippingMode).toBe('GROUPED');
    expect(Number(data.totalAmount)).toBe(15);
    expect(data.items).toEqual([expect.objectContaining({ name: 'Carta suelta', price: 7.5, quantity: 2 })]);
    expect(data.items[0].id).toMatch(/^custom_/);
  });

  it('rejects custom lines without a name or with an invalid price, and custom ids as catalog products', async () => {
    for (const invalid of [
      { ...body, items: [{ custom: true, name: ' ', price: 1, quantity: 1 }] },
      { ...body, items: [{ custom: true, name: 'Carta', price: 1.001, quantity: 1 }] },
      { ...body, items: [{ custom: true, name: 'Carta', price: -1, quantity: 1 }] },
      { ...body, items: [{ productId: 'custom_x', quantity: 1 }] },
    ]) {
      expect((await POST(request(invalid))).status).toBe(400);
    }
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it('rejects invalid quantities, duplicate lines, and invalid shipping', async () => {
    for (const invalid of [
      { ...body, items: [{ productId: 'product', quantity: 0 }] },
      { ...body, items: [body.items[0], body.items[0]] },
      { ...body, shippingCost: 1.001 },
    ]) {
      expect((await POST(request(invalid))).status).toBe(400);
    }
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it('fails instead of creating an order if stock is insufficient', async () => {
    mocks.stock.mockResolvedValue({ count: 0 });
    expect((await POST(request())).status).toBe(400);
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('rejects an unregistered customer', async () => {
    mocks.user.mockResolvedValue(null);
    expect((await POST(request())).status).toBe(400);
    expect(mocks.stock).not.toHaveBeenCalled();
  });
});
