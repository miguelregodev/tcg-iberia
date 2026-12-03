/**
 * Route-level tests for admin-created B2B clients (POST /api/admin/b2b/customers).
 */
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  isAdmin: vi.fn(),
  customerFindUnique: vi.fn(),
  customerCreate: vi.fn(),
  tokenCreate: vi.fn(),
  sendActivationEmail: vi.fn(),
  captureException: vi.fn(),
}));

vi.mock('@/lib/db', () => ({
  db: {
    b2bCustomer: { findUnique: mocks.customerFindUnique },
    $transaction: async (fn: (tx: unknown) => unknown) =>
      fn({
        b2bCustomer: { create: mocks.customerCreate },
        b2bActivationToken: { create: mocks.tokenCreate },
      }),
  },
}));
vi.mock('@sentry/nextjs', () => ({ captureException: mocks.captureException }));
vi.mock('@/lib/b2b/admin-auth', () => ({ isAdminAuthenticated: mocks.isAdmin }));
vi.mock('@/lib/b2b/emails', () => ({ sendB2bActivationEmail: mocks.sendActivationEmail }));
vi.mock('@/lib/b2b/tokens', () => ({
  issueActivationToken: () => ({
    raw: 'raw-token',
    hash: 'hash',
    expiresAt: new Date('2030-01-01T00:00:00Z'),
  }),
  B2B_ACTIVATION_TOKEN_TTL_HOURS: 48,
}));

import { POST } from '@/app/api/admin/b2b/customers/route';

const validBody = {
  email: '  Cliente@Example.com ',
  companyName: 'Tienda Test SL',
  vatNumber: 'b12345678',
  activity: 'ONLINE_STORE',
  shippingAddress: 'Calle Mayor 1, Madrid',
  contactName: 'Ana',
  phone: '600000000',
};

const post = (body: unknown) =>
  new NextRequest('https://shop.example.com/api/admin/b2b/customers', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json' },
  });

describe('POST /api/admin/b2b/customers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.isAdmin.mockReturnValue(true);
    mocks.customerFindUnique.mockResolvedValue(null);
    mocks.customerCreate.mockImplementation(async ({ data }) => ({ id: 'cust-1', ...data }));
    mocks.tokenCreate.mockResolvedValue({});
    mocks.sendActivationEmail.mockResolvedValue(undefined);
  });

  it('rejects non-admin requests', async () => {
    mocks.isAdmin.mockReturnValue(false);
    const res = await POST(post(validBody));
    expect(res.status).toBe(401);
    expect(mocks.customerCreate).not.toHaveBeenCalled();
  });

  it('reports every missing required field', async () => {
    const res = await POST(post({ ...validBody, email: 'not-an-email', phone: '' }));
    const data = await res.json();
    expect(res.status).toBe(400);
    expect(data.missing).toEqual(['Teléfono', 'Email válido']);
    expect(mocks.customerCreate).not.toHaveBeenCalled();
  });

  it('refuses an email that already belongs to a customer', async () => {
    mocks.customerFindUnique.mockResolvedValue({ id: 'existing' });
    const res = await POST(post(validBody));
    expect(res.status).toBe(409);
    expect(mocks.customerCreate).not.toHaveBeenCalled();
  });

  it('creates a PENDING customer with a normalized email and sends the activation email', async () => {
    const res = await POST(post(validBody));
    const data = await res.json();

    expect(res.status).toBe(201);
    expect(mocks.customerFindUnique).toHaveBeenCalledWith({
      where: { email: 'cliente@example.com' },
      select: { id: true },
    });
    expect(mocks.customerCreate.mock.calls[0][0].data).toMatchObject({
      email: 'cliente@example.com',
      status: 'PENDING',
      vatNumber: 'B12345678',
      activityOther: null,
    });
    expect(mocks.tokenCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({ customerId: 'cust-1', tokenHash: 'hash' }),
    });
    expect(mocks.sendActivationEmail).toHaveBeenCalledWith(
      expect.objectContaining({ email: 'cliente@example.com', companyName: 'Tienda Test SL' })
    );
    expect(data.emailSent).toBe(true);
  });
});
