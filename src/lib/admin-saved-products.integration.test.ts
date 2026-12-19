import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const databaseUrl = process.env.TCG_ADMIN_SAVED_PRODUCTS_TEST_DATABASE_URL;

describe.skipIf(!databaseUrl)('Admin saved products on local PostgreSQL', () => {
  let db: typeof import('@/lib/db')['db'];
  let list: typeof import('./admin-saved-products')['listAdminSavedProducts'];

  const prefix = randomUUID();
  const products = Array.from({ length: 25 }, (_, index) => {
    const slug = `${prefix}-${String(index).padStart(2, '0')}`;
    return { id: slug, slug, name: 'Test box', description: 'Test box', price: 99 };
  });
  const product = products[24];
  const retailId = `${prefix}-retail`;
  const wholesaleId = `${prefix}-wholesale`;
  const retailEmail = `${retailId}@example.test`;
  const wholesaleEmail = `${wholesaleId}@example.test`;
  const earlier = new Date('2026-03-27T15:00:00Z');
  const later = new Date('2026-03-30T15:00:00Z');

  beforeAll(async () => {
    const url = new URL(databaseUrl!);
    if (url.hostname !== '127.0.0.1' || !/^\/tcg_admin_saved_products_test_[a-z0-9]+$/.test(url.pathname)) {
      throw new Error('Use an isolated local tcg_admin_saved_products_test_* database.');
    }

    vi.stubEnv('DATABASE_URL', databaseUrl);
    ({ db } = await import('@/lib/db'));
    ({ listAdminSavedProducts: list } = await import('./admin-saved-products'));

    await db.$transaction([
      db.product.createMany({ data: products }),
      db.user.create({ data: { id: retailId, email: retailEmail, fullName: 'Retail Customer' } }),
      db.b2bCustomer.create({ data: {
        id: wholesaleId, email: wholesaleEmail, status: 'ACTIVE', companyName: 'Test Store',
        vatNumber: 'B12345678', activity: 'ONLINE_STORE', shippingAddress: 'Test address',
        contactName: 'Wholesale Customer', phone: '600000000',
      } }),
      db.favorite.create({ data: { productId: product.id, userId: retailId, createdAt: earlier } }),
      db.b2bFavorite.createMany({
        data: products.map(({ id }) => ({
          productId: id, customerId: wholesaleId, createdAt: id === product.id ? earlier : later,
        })),
      }),
      db.stockAlert.createMany({
        data: [
          { productId: product.id, userId: retailId, email: retailEmail, createdAt: earlier, status: 'CANCELLED' },
          { productId: product.id, email: wholesaleEmail, createdAt: later, status: 'SENT' },
        ],
      }),
      db.b2bStockAlert.create({
        data: { productId: product.id, customerId: wholesaleId, createdAt: earlier, status: 'PENDING' },
      }),
    ]);
  });

  afterAll(async () => {
    if (db) {
      await db.$transaction([
        db.product.deleteMany({ where: { id: { in: products.map(({ id }) => id) } } }),
        db.user.deleteMany({ where: { id: retailId } }),
        db.b2bCustomer.deleteMany({ where: { id: wholesaleId } }),
      ]);
      await db.$disconnect();
    }
    vi.unstubAllEnvs();
  });

  it('paginates favorites across channels newest-first, without losing a record on a timestamp tie', async () => {
    const first = await list({ section: 'favorites', channel: 'all', page: 1 });
    const second = await list({ section: 'favorites', channel: 'all', page: 2 });
    const retailOnly = await list({ section: 'favorites', channel: 'b2c', page: 1 });

    expect(first.hasNextPage).toBe(true);
    expect(first.entries.map(({ productId }) => productId)).toEqual(products.map(({ id }) => id));
    expect(first.entries[0]).toMatchObject({
      customerType: 'B2B', companyName: 'Test Store', customerName: 'Wholesale Customer',
      email: wholesaleEmail, createdAt: later, productName: 'Test box', productSlug: products[0].slug,
    });
    expect(second).toMatchObject({
      hasNextPage: false,
      entries: [{
        customerType: 'B2C', customerName: 'Retail Customer', email: retailEmail,
        createdAt: earlier, productId: product.id, productSlug: product.slug,
      }],
    });
    expect(retailOnly).toEqual(second);
  });

  it('shows alert identities and statuses without treating an unlinked email as a B2B account', async () => {
    const all = await list({ section: 'alerts', channel: 'all', page: 1 });
    const wholesaleOnly = await list({ section: 'alerts', channel: 'b2b', page: 1 });

    expect(all.entries).toMatchObject([
      {
        customerType: 'B2C', hasAccount: false, customerName: null, email: wholesaleEmail,
        productId: product.id, status: 'SENT', createdAt: later,
      },
      {
        customerType: 'B2B', hasAccount: true, companyName: 'Test Store', customerName: 'Wholesale Customer',
        email: wholesaleEmail, productId: product.id, status: 'PENDING', createdAt: earlier,
      },
      {
        customerType: 'B2C', hasAccount: true, customerName: 'Retail Customer', email: retailEmail,
        productId: product.id, status: 'CANCELLED', createdAt: earlier,
      },
    ]);
    expect(wholesaleOnly).toEqual({ entries: [all.entries[1]], hasNextPage: false });
  });
});
