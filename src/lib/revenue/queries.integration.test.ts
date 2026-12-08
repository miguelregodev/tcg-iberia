import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { db } from '@/lib/db';
import { getRevenueDay, getRevenueReport } from './queries';
import { lastSevenRevenueDays } from './calendar';

const enabled = process.env.RUN_REVENUE_INTEGRATION_TESTS === '1';

describe.skipIf(!enabled)('revenue PostgreSQL integration', () => {
  const prefix = `rv-${randomUUID().slice(0, 12)}`;
  let customerId: string;
  let sequence = 0;
  let safeDatabase = false;

  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL || '');
    if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.pathname !== '/tcg_revenue_test') {
      throw new Error('Revenue integration tests require a dedicated local tcg_revenue_test database');
    }
    safeDatabase = true;
    const customer = await db.b2bCustomer.create({
      data: {
        email: `${prefix}@example.test`, companyName: 'Revenue Test Company', vatNumber: prefix,
        activity: 'ONLINE_STORE', shippingAddress: 'Test address', contactName: 'Test', phone: '000',
      },
    });
    customerId = customer.id;
  });

  afterEach(async () => {
    if (!safeDatabase) return;
    if (customerId) {
      await db.b2bDocument.deleteMany({ where: { customerId } });
      await db.b2bOrder.deleteMany({ where: { customerId } });
    }
    await db.order.deleteMany({ where: { orderNumber: { startsWith: prefix } } });
  });

  afterAll(async () => {
    if (!safeDatabase) return;
    if (customerId) await db.b2bCustomer.delete({ where: { id: customerId } });
    await db.$disconnect();
  });

  function retail(overrides: Partial<Prisma.OrderUncheckedCreateInput> = {}) {
    return db.order.create({
      data: {
        orderNumber: `${prefix}-${++sequence}`, fullName: 'Retail Test', email: 'retail@example.test',
        phone: '000', shippingAddress: 'Test', shippingPostalCode: '00000', shippingCity: 'Test',
        shippingLocality: 'Test', shippingProvince: 'Test', items: [],
        totalAmount: '12.34', paymentAmount: '0.01', paymentStatus: 'PAID',
        paymentPaidAt: new Date('2026-12-08T12:00:00Z'),
        createdAt: new Date('2026-11-01T12:00:00Z'), ...overrides,
      },
    });
  }

  function business(overrides: Partial<Prisma.B2bOrderUncheckedCreateInput> = {}) {
    return db.b2bOrder.create({
      data: {
        customerId, orderNumber: `${prefix}-${++sequence}`, items: [],
        customerSnapshot: { companyName: 'Company at purchase' },
        subtotal: '100', ivaAmount: '21', shippingCost: '5', total: '126.05',
        paymentStatus: 'PAID', status: 'ACCEPTED', paidAt: new Date('2026-12-08T12:00:00Z'),
        createdAt: new Date('2026-11-01T12:00:00Z'), ...overrides,
      },
    });
  }

  it('counts only current PAID, non-returned orders, using gross totals and exact cents across both channels', async () => {
    await retail();
    await business({ status: 'CANCELLED' });
    await retail({ status: 'DEVUELTO' });
    await business({ fulfillmentStatus: 'RETURNED' });
    for (const paymentStatus of ['PENDING_PAYMENT', 'PAYMENT_FAILED', 'CANCELLED'] as const) {
      await retail({ paymentStatus });
    }
    for (const paymentStatus of ['PENDING', 'REFUNDED', 'CANCELLED'] as const) {
      await business({ paymentStatus });
    }
    const report = await getRevenueReport(lastSevenRevenueDays(new Date('2026-12-08T12:00:00Z')));
    expect(report.days).toHaveLength(7);
    expect(report.days.map((row) => row.date)).toEqual([
      '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08',
    ]);
    expect(report.days.slice(0, 6).every((day) => day.combined.orderCount === 0)).toBe(true);
    expect(report.totals.b2c).toMatchObject({ revenueCents: 1234, orderCount: 1 });
    expect(report.totals.b2b).toMatchObject({ revenueCents: 12605, orderCount: 1 });
    expect(report.totals.combined).toMatchObject({ revenueCents: 13839, orderCount: 2 });
    expect(report.days.reduce((sum, day) => sum + day.combined.revenueCents, 0)).toBe(report.totals.combined.revenueCents);
    for (const day of report.days) expect(day.combined.revenueCents).toBe(day.b2c.revenueCents + day.b2b.revenueCents);
    for (const channel of ['B2C', 'B2B', 'COMBINED'] as const) {
      const detail = await getRevenueDay('2026-12-08', channel, 1);
      expect(detail.orders.every((order) => order.paymentStatus === 'PAID')).toBe(true);
      expect(detail.orders.reduce((sum, order) => sum + order.revenueCents, 0)).toBe(detail.total.revenueCents);
      if (channel !== 'COMBINED') expect(detail.orders.every((order) => order.channel === channel)).toBe(true);
    }
  });

  it.each([
    ['2026-03-29', '2026-03-28T23:00:00.000Z', '2026-03-29T22:00:00.000Z'],
    ['2026-10-25', '2026-10-24T22:00:00.000Z', '2026-10-25T23:00:00.000Z'],
  ])('groups payment confirmations on the Madrid DST day %s', async (date, start, until) => {
    await retail({ paymentPaidAt: new Date(start) });
    await business({ paidAt: new Date(new Date(until).getTime() - 1) });
    await retail({ paymentPaidAt: new Date(new Date(start).getTime() - 1) });
    await business({ paidAt: new Date(until) });
    const report = await getRevenueReport({ start: date, end: date });
    expect(report.totals.combined.orderCount).toBe(2);
    expect((await getRevenueDay(date, 'COMBINED', 1)).total).toEqual(report.totals.combined);
  });

  it('flags missing legacy payment timestamps and uses creation rather than mutable updatedAt', async () => {
    await retail({
      paymentPaidAt: null, createdAt: new Date('2026-12-07T23:00:00Z'),
      updatedAt: new Date('2026-12-10T12:00:00Z'),
    });
    await business({ paidAt: null, createdAt: new Date('2026-12-07T23:00:00Z') });
    const detail = await getRevenueDay('2026-12-08', 'COMBINED', 1);
    expect(detail.total.estimatedDateOrderCount).toBe(2);
    expect(detail.orders.every((order) => order.estimatedDate)).toBe(true);
    expect((await getRevenueReport({ start: '2026-12-10', end: '2026-12-10' })).totals.combined.orderCount).toBe(0);
  });

  it('removes orders from both aggregates and details when their payment status changes', async () => {
    const order = await retail();
    const b2b = await business();
    expect((await getRevenueDay('2026-12-08', 'COMBINED', 1)).total.orderCount).toBe(2);
    await db.order.update({ where: { id: order.id }, data: { paymentStatus: 'CANCELLED' } });
    await db.b2bOrder.update({ where: { id: b2b.id }, data: { paymentStatus: 'REFUNDED' } });
    expect((await getRevenueReport({ start: '2026-12-08', end: '2026-12-08' })).totals.combined.revenueCents).toBe(0);
    expect((await getRevenueDay('2026-12-08', 'COMBINED', 1)).orders).toEqual([]);
  });

  it('does not duplicate revenue for multiple invoices, and uses existing order routes', async () => {
    const b2c = await retail();
    const b2b = await business();
    await db.b2bDocument.createMany({
      data: (['INVOICE', 'CORRECTIVE_INVOICE', 'PROFORMA'] as const).map((type, index) => ({
        orderId: b2b.id, customerId, type, status: 'ISSUED',
        number: `${prefix}-doc-${index}`, issuedAt: new Date(), total: '126.05',
      })),
    });
    const detail = await getRevenueDay('2026-12-08', 'COMBINED', 1);
    expect(detail.total.orderCount).toBe(2);
    expect(detail.orders.find((order) => order.id === b2c.id)?.href).toBe(`/admin/orders/${b2c.id}`);
    expect(detail.orders.find((order) => order.id === b2b.id)).toMatchObject({
      customer: 'Company at purchase', href: `/admin/b2b?tab=orders&orderId=${b2b.id}`,
    });
    expect(detail.orders.find((order) => order.id === b2b.id)?.invoices).toHaveLength(2);
    expect(detail.total.revenueCents).toBe(13839);
  });

  it('paginates over a thousand paid orders without losing totals or repeating orders', async () => {
    await db.order.createMany({
      data: Array.from({ length: 1053 }, (_, index) => ({
        orderNumber: `${prefix}-${index}`, fullName: 'Retail Test', email: 'retail@example.test',
        phone: '000', shippingAddress: 'Test', shippingPostalCode: '00000', shippingCity: 'Test',
        shippingLocality: 'Test', shippingProvince: 'Test', items: [],
        totalAmount: '0.10', paymentStatus: 'PAID',
        paymentPaidAt: new Date('2026-12-08T12:00:00Z'),
      })),
    });
    const first = await getRevenueDay('2026-12-08', 'B2C', 1);
    const last = await getRevenueDay('2026-12-08', 'B2C', 22);
    expect(first.orders).toHaveLength(50);
    expect(last.orders).toHaveLength(3);
    expect(last.total).toMatchObject({ orderCount: 1053, revenueCents: 10530 });
    expect(last.totalPages).toBe(22);
    expect(new Set([...first.orders, ...last.orders].map((order) => order.id)).size).toBe(53);
  });
});
