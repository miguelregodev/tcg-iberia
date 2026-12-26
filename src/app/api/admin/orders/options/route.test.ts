import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ admin: vi.fn(), users: vi.fn(), products: vi.fn() }));
vi.mock('@/lib/admin-auth', () => ({ isAdminAuthenticated: mocks.admin }));
vi.mock('@/lib/observability/sentry', () => ({ captureServerError: vi.fn() }));
vi.mock('@/lib/db', () => ({
  db: { user: { findMany: mocks.users }, product: { findMany: mocks.products } },
}));

import { GET } from './route';

const request = (query: string) => new NextRequest(`http://localhost/api/admin/orders/options?${query}`);

beforeEach(() => {
  vi.resetAllMocks();
  mocks.admin.mockReturnValue(true);
});

describe('manual order searches', () => {
  it('requires admin authentication and a valid search', async () => {
    mocks.admin.mockReturnValue(false);
    expect((await GET(request('type=customers&search=ab'))).status).toBe(401);
    mocks.admin.mockReturnValue(true);
    expect((await GET(request('type=b2b&search=ab'))).status).toBe(400);
    expect((await GET(request(`type=customers&search=${'a'.repeat(101)}`))).status).toBe(400);
    expect(mocks.users).not.toHaveBeenCalled();
  });

  it('lists customers before a search is entered', async () => {
    mocks.users.mockResolvedValue([]);
    expect((await GET(request('type=customers'))).status).toBe(200);
    expect(mocks.users).toHaveBeenCalledWith(expect.objectContaining({
      where: { email: { contains: '', mode: 'insensitive' } },
      take: 20,
    }));
  });

  it('searches retail users by email with a limited result set', async () => {
    mocks.users.mockResolvedValue([{ id: 'user', email: 'customer@example.test' }]);
    const response = await GET(request('type=customers&search=Example'));
    expect(response.status).toBe(200);
    expect(mocks.users).toHaveBeenCalledWith(expect.objectContaining({
      where: { email: { contains: 'Example', mode: 'insensitive' } },
      take: 20,
    }));
    expect(await response.json()).toEqual([{ id: 'user', email: 'customer@example.test' }]);
  });

  it('serializes product prices for the selection UI', async () => {
    mocks.products.mockResolvedValue([{ id: 'product', name: 'Cards', price: '12.50', liveOpeningPrice: '14.00', discountPercentage: '10', stock: 2 }]);
    const response = await GET(request('type=products&search=Cards'));
    expect(await response.json()).toEqual([{ id: 'product', name: 'Cards', price: 12.5, liveOpeningPrice: 14, discountPercentage: 10, stock: 2 }]);
  });
});
