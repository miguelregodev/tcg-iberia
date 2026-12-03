import { NextRequest } from 'next/server';
import { Prisma } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  enabled: vi.fn(),
  auth: vi.fn(),
  b2b: vi.fn(),
  product: vi.fn(),
  estimate: vi.fn(),
  capture: vi.fn(),
}));
vi.mock('@/lib/loyalty/local-preview', () => ({ isLoyaltyCheckoutEnabled: mocks.enabled }));
vi.mock('@/lib/auth', () => ({ auth: mocks.auth }));
vi.mock('@/lib/b2b/session', () => ({ getB2bSessionFromRequest: mocks.b2b }));
vi.mock('@/lib/loyalty/product-points', () => ({ getProductPointsEstimate: mocks.estimate }));
vi.mock('@/lib/observability/sentry', () => ({ captureServerError: mocks.capture }));
vi.mock('@/lib/db', () => ({ db: { product: { findUnique: mocks.product } } }));

import { GET } from './route';

const request = (productId: string | null = 'prod_1') =>
  new NextRequest(`http://localhost/api/user/loyalty/product-points${productId ? `?productId=${productId}` : ''}`);

const estimate = {
  tierName: 'Avanzado', personalized: true,
  sealed: { points: 156, value: '1.56' }, live: null,
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.enabled.mockReturnValue(true);
  mocks.b2b.mockResolvedValue(null);
  mocks.auth.mockResolvedValue({ user: { id: 'customer' } });
  mocks.product.mockResolvedValue({
    visible: true, price: new Prisma.Decimal('125.00'), liveOpeningPrice: null, discountPercentage: new Prisma.Decimal('10'),
  });
  mocks.estimate.mockResolvedValue(estimate);
});

describe('GET /api/user/loyalty/product-points', () => {
  it('returns the signed-in customer tier estimate privately, from database retail prices', async () => {
    const response = await GET(request());
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await response.json()).toEqual({ estimate });
    expect(mocks.estimate).toHaveBeenCalledWith({ price: 125, liveOpeningPrice: null, discountPercentage: 10 }, 'customer');
  });

  it('never calculates a tier for B2B sessions', async () => {
    mocks.b2b.mockResolvedValue({ customer: { id: 'b2b', status: 'ACTIVE' } });
    const response = await GET(request());
    expect(response.status).toBe(403);
    expect(mocks.auth).not.toHaveBeenCalled();
    expect(mocks.estimate).not.toHaveBeenCalled();
  });

  it('requires a customer session (anonymous visitors use the page default)', async () => {
    mocks.auth.mockResolvedValue(null);
    expect((await GET(request())).status).toBe(401);
    expect(mocks.estimate).not.toHaveBeenCalled();
  });

  it('rejects missing or hidden products and a disabled program', async () => {
    expect((await GET(request(null))).status).toBe(400);
    mocks.product.mockResolvedValue({ visible: false, price: new Prisma.Decimal(1), liveOpeningPrice: null, discountPercentage: null });
    expect((await GET(request())).status).toBe(404);
    mocks.product.mockResolvedValue(null);
    expect((await GET(request())).status).toBe(404);
    mocks.enabled.mockReturnValue(false);
    expect((await GET(request())).status).toBe(404);
    expect(mocks.estimate).not.toHaveBeenCalled();
  });

  it('reports failures without leaking details', async () => {
    mocks.estimate.mockRejectedValue(new Error('database unavailable'));
    const response = await GET(request());
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: 'No se pudieron calcular los puntos.' });
    expect(mocks.capture).toHaveBeenCalledOnce();
  });
});
