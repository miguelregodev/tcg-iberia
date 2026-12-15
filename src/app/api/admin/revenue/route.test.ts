import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAdminSessionToken } from '@/lib/admin-auth';

const mocks = vi.hoisted(() => ({ report: vi.fn(), day: vi.fn(), capture: vi.fn() }));
vi.mock('@/lib/revenue/queries', () => ({ getRevenueReport: mocks.report, getRevenueDay: mocks.day }));
vi.mock('@/lib/observability/sentry', () => ({ captureServerError: mocks.capture }));

import { GET } from './route';
import { GET as GET_DAY } from './day/route';

function request(path: string, token = createAdminSessionToken('revenue-route-test')) {
  return new NextRequest(`http://localhost/api/admin/revenue${path}`, {
    headers: { cookie: `tcg_admin_auth=${token}` },
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('ADMIN_PASSWORD', 'revenue-route-test');
});
afterEach(() => vi.unstubAllEnvs());

describe('admin revenue authorization and validation', () => {
  it.each(['', 'true', createAdminSessionToken('wrong-password')])('rejects invalid session %s before querying', async (token) => {
    expect((await GET(request('?start=2026-12-02&end=2026-12-08', token))).status).toBe(401);
    expect((await GET_DAY(request('/day?date=2026-12-08&channel=B2C', token))).status).toBe(401);
    expect(mocks.report).not.toHaveBeenCalled();
    expect(mocks.day).not.toHaveBeenCalled();
  });

  it('rejects expired signed admin sessions', async () => {
    const expired = createAdminSessionToken('revenue-route-test', Date.now() - 25 * 60 * 60 * 1000);
    expect((await GET(request('?start=2026-12-02&end=2026-12-08', expired))).status).toBe(401);
  });

  it.each(['?start=2026-02-30&end=2026-03-01', '?start=2026-12-09&end=2026-12-08', ''])(
    'rejects invalid ranges %s before querying', async (query) => {
      expect((await GET(request(query))).status).toBe(400);
      expect(mocks.report).not.toHaveBeenCalled();
    },
  );

  it.each([
    '/day?date=2026-12-08&channel=retail', '/day?date=invalid&channel=B2B',
    '/day?date=2026-12-08&channel=COMBINED&page=-1',
  ])('rejects invalid detail inputs %s', async (query) => {
    expect((await GET_DAY(request(query))).status).toBe(400);
    expect(mocks.day).not.toHaveBeenCalled();
  });

  it('returns a private uncached report for an authenticated admin', async () => {
    mocks.report.mockResolvedValue({ days: [], totals: {} });
    const response = await GET(request('?start=2026-12-02&end=2026-12-08'));
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(mocks.report).toHaveBeenCalledWith({ start: '2026-12-02', end: '2026-12-08' });
  });

  it.each(['B2C', 'B2B', 'COMBINED'])('passes date, channel %s and page to the daily query', async (channel) => {
    mocks.day.mockResolvedValue({ orders: [] });
    const response = await GET_DAY(request(`/day?date=2026-12-08&channel=${channel}&page=2`));
    expect(response.status).toBe(200);
    expect(mocks.day).toHaveBeenCalledWith('2026-12-08', channel, 2);
  });

  it.each([GET, GET_DAY])('logs query failures and returns a sanitized error', async (handler) => {
    const error = new Error('private database details');
    mocks.report.mockRejectedValue(error);
    mocks.day.mockRejectedValue(error);
    const logging = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const response = await handler(request('?start=2026-12-08&end=2026-12-08&date=2026-12-08&channel=B2C'));
      expect(response.status).toBe(500);
      expect(JSON.stringify(await response.json())).not.toContain('private database details');
      expect(mocks.capture).toHaveBeenCalledWith(expect.objectContaining({ error }));
    } finally {
      logging.mockRestore();
    }
  });
});
