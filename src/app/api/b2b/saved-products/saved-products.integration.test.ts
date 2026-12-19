import { randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const smtp = vi.hoisted(() => ({ sendMail: vi.fn() }));
const sentry = vi.hoisted(() => ({ captureException: vi.fn() }));
vi.mock('nodemailer', () => ({ createTransport: () => smtp, default: { createTransport: () => smtp } }));
vi.mock('@sentry/nextjs', () => sentry);

const databaseUrl = process.env.TCG_B2B_SAVED_PRODUCTS_TEST_DATABASE_URL;

describe.skipIf(!databaseUrl)('B2B favorites and restock alerts on local PostgreSQL', () => {
  let db: typeof import('@/lib/db')['db'];
  let routes: typeof import('./route');
  let patchStock: typeof import('@/app/api/admin/products/[id]/stock/route')['PATCH'];
  const productIds: string[] = [];
  const accounts: { id: string; email: string; cookie: string }[] = [];

  function request(method: string, query = '', body?: object, cookie?: string) {
    return new NextRequest(`http://localhost/api/b2b/saved-products${query}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
      ...(body && { body: JSON.stringify(body) }),
    });
  }

  async function createProduct() {
    const slug = `b2b-saved-test-${randomUUID()}`;
    const product = await db.product.create({
      data: {
        slug, name: 'Test box', description: 'Test box', tcgId: 'pokemon',
        type: 'Booster Box', price: 99, b2bPrice: 70, b2bPriceNoShrink: 60, stock: 0, noShrinkStock: 0,
      },
    });
    productIds.push(product.id);
    return product;
  }

  async function restock(id: string, variant: 'SEALED' | 'NO_SHRINK', stock: number) {
    const response = await patchStock(new NextRequest(`http://localhost/api/admin/products/${id}/stock`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: 'tcg_admin_auth=test' },
      body: JSON.stringify({ variant, stock }),
    }), { params: Promise.resolve({ id }) });
    expect(response.status).toBe(200);
  }

  beforeAll(async () => {
    const url = new URL(databaseUrl!);
    if (url.hostname !== '127.0.0.1' || !/^\/tcg_b2b_saved_products_test_[a-z0-9]+$/.test(url.pathname)) {
      throw new Error('Use an isolated local tcg_b2b_saved_products_test_* database.');
    }
    vi.stubEnv('DATABASE_URL', databaseUrl);
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://store.example.test');
    vi.stubEnv('SMTP_HOST', 'smtp.example.test');
    vi.stubEnv('SMTP_PORT', '587');
    vi.stubEnv('SMTP_USER', 'store@example.test');
    vi.stubEnv('SMTP_PASSWORD', 'test-only');
    ({ db } = await import('@/lib/db'));
    routes = await import('./route');
    ({ PATCH: patchStock } = await import('@/app/api/admin/products/[id]/stock/route'));
    const { createB2bSession } = await import('@/lib/b2b/session');
    for (let i = 0; i < 2; i++) {
      const { id, email } = await db.b2bCustomer.create({
        data: {
          email: `${randomUUID()}@example.test`, status: 'ACTIVE', companyName: 'Test shop',
          vatNumber: 'B12345678', activity: 'ONLINE_STORE', shippingAddress: 'Test',
          contactName: 'Test', phone: '600000000',
        },
      });
      accounts.push({ id, email, cookie: `b2b_session=${await createB2bSession(id, new NextResponse())}` });
    }
  });

  beforeEach(() => {
    smtp.sendMail.mockReset().mockResolvedValue({});
    sentry.captureException.mockClear();
  });

  afterAll(async () => {
    if (db) {
      const customerIds = accounts.map(({ id }) => id);
      await db.b2bOrder.deleteMany({ where: { customerId: { in: customerIds } } });
      await db.b2bCustomer.deleteMany({ where: { id: { in: customerIds } } });
      await db.b2bInventoryMovement.deleteMany({ where: { productId: { in: productIds } } });
      await db.product.deleteMany({ where: { id: { in: productIds } } });
      await db.$disconnect();
    }
    vi.unstubAllEnvs();
  });

  it('requires B2B authentication and keeps favorites private and separate from retail', async () => {
    const product = await createProduct();
    const { id: productId } = product;
    await db.product.update({
      where: { id: productId },
      data: { imageUrl: '/images/favorite.png', b2bPrice: null, stock: 12, noShrinkStock: 2 },
    });
    const query = `?productId=${productId}`;
    const [buyer, other] = accounts;
    expect((await routes.POST(request('POST', '', { productId }))).status).toBe(401);
    for (const response of await Promise.all([
      routes.POST(request('POST', '', { productId, customerId: other.id }, buyer.cookie)),
      routes.POST(request('POST', '', { productId }, buyer.cookie)),
    ])) expect(response.status).toBe(200);

    expect(await (await routes.GET(request('GET', '', undefined, buyer.cookie))).json()).toMatchObject({
      favorites: [{ product: { id: productId, slug: product.slug, imageUrl: '/images/favorite.png', price: 49.59, stock: 2 } }],
    });
    await routes.DELETE(request('DELETE', query, undefined, other.cookie));
    expect(await (await routes.GET(request('GET', query, undefined, buyer.cookie))).json()).toEqual({ isFavorited: true });
    expect(await (await routes.GET(request('GET', query, undefined, other.cookie))).json()).toEqual({ isFavorited: false });
    expect(await db.favorite.count({ where: { productId } })).toBe(0);
    expect(await db.product.findUnique({ where: { id: productId }, select: { favoriteCount: true } })).toEqual({ favoriteCount: 0 });

    await routes.DELETE(request('DELETE', query, undefined, buyer.cookie));
    expect(await (await routes.GET(request('GET', query, undefined, buyer.cookie))).json()).toEqual({ isFavorited: false });
  });

  it.each([
    ['SEALED', 'NO_SHRINK'],
    ['NO_SHRINK', 'SEALED'],
  ] as const)('sends one product alert when %s restocks first, with no second email for %s', async (first, second) => {
    const { id: productId, slug } = await createProduct();
    const [buyer, other] = accounts;
    const alert = { productId, kind: 'stock-alert', email: other.email };
    const subscribe = () => routes.POST(request('POST', '', alert, buyer.cookie));
    expect(await (await subscribe()).json()).toEqual({ alreadyExists: false });
    expect(await (await subscribe()).json()).toEqual({ alreadyExists: true });
    expect(await (await routes.GET(request('GET', '', undefined, buyer.cookie))).json()).toMatchObject({
      alerts: [{ product: { id: productId, stock: 0 }, createdAt: expect.any(String), status: 'PENDING' }],
    });
    expect(smtp.sendMail).not.toHaveBeenCalled();
    await restock(productId, first, 2);
    expect(smtp.sendMail).toHaveBeenCalledTimes(1);
    expect(smtp.sendMail).toHaveBeenCalledWith(expect.objectContaining({
      to: buyer.email,
      text: expect.stringContaining(`https://store.example.test/b2b/product/${slug}`),
      html: expect.stringContaining('Test box'),
    }));
    expect((await subscribe()).status).toBe(409);
    await restock(productId, second, 3);
    expect(smtp.sendMail).toHaveBeenCalledTimes(1);
    expect(sentry.captureException.mock.calls.map(([error]) => String(error))).toEqual([]);
  });

  it('does not send an alert for inventory without a wholesale price', async () => {
    const { id: productId } = await createProduct();
    const [buyer] = accounts;
    await db.product.update({ where: { id: productId }, data: { b2bPriceNoShrink: null } });
    expect((await routes.POST(request('POST', '', { productId, kind: 'stock-alert' }, buyer.cookie))).status).toBe(200);
    await restock(productId, 'NO_SHRINK', 1);
    expect(smtp.sendMail).not.toHaveBeenCalled();
    await restock(productId, 'SEALED', 1);
    expect(smtp.sendMail).toHaveBeenCalledOnce();
  });

  it('keeps SMTP failures pending and allows the owner to cancel before retry', async () => {
    const { id: productId } = await createProduct();
    const [buyer, other] = accounts;
    const alert = { productId, kind: 'stock-alert' };
    const query = `?productId=${productId}&kind=stock-alert`;
    expect((await routes.POST(request('POST', '', alert, buyer.cookie))).status).toBe(200);
    const smtpError = new Error('SMTP unavailable');
    smtp.sendMail.mockRejectedValueOnce(smtpError);
    await restock(productId, 'SEALED', 1);
    expect(sentry.captureException).toHaveBeenCalledWith(smtpError, expect.anything());
    expect(await db.b2bStockAlert.findFirst({ where: { productId } })).toMatchObject({ status: 'PENDING', notifiedAt: null });
    expect((await routes.DELETE(request('DELETE', query, undefined, other.cookie))).status).toBe(409);
    expect((await routes.DELETE(request('DELETE', query, undefined, buyer.cookie))).status).toBe(200);
    await restock(productId, 'SEALED', 2);
    expect(smtp.sendMail).toHaveBeenCalledTimes(1);
  });

  it('notifies subscribers when a wholesale cancellation returns the last sold unit', async () => {
    const product = await createProduct();
    const [buyer, subscriber] = accounts;
    await restock(product.id, 'NO_SHRINK', 1);
    const { createB2bOrder, cancelB2bOrder } = await import('@/lib/b2b/orders');
    const { order } = await createB2bOrder({
      customer: await db.b2bCustomer.findUniqueOrThrow({ where: { id: buyer.id } }),
      lines: [{ productId: product.id, variant: 'NO_SHRINK', quantity: 1, discountPercent: 0 }],
      notes: null, internalNotes: null, shippingCostCents: 0, source: 'CUSTOMER',
      actor: 'b2b-saved-products-test', idempotencyKey: null, initialStatus: 'PENDING', rejectOnUnpricedLines: true,
    });
    const alert = { productId: product.id, kind: 'stock-alert' };
    expect((await routes.POST(request('POST', '', alert, subscriber.cookie))).status).toBe(200);
    await cancelB2bOrder({ orderId: order.id, actor: 'b2b-saved-products-test', by: 'admin', reason: null });
    expect(smtp.sendMail).toHaveBeenCalledOnce();
    expect(smtp.sendMail).toHaveBeenCalledWith(expect.objectContaining({ to: subscriber.email }));
  });
});
