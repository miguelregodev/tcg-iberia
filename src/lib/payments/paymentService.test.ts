import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  transaction: vi.fn(),
  find: vi.fn(),
  update: vi.fn(),
  stock: vi.fn(),
  finalize: vi.fn(),
  emails: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/db', () => ({ db: { $transaction: mocks.transaction } }));
vi.mock('@/lib/email', () => ({ sendOrderEmails: mocks.emails }));
vi.mock('@/lib/observability/sentry', () => ({ captureServerError: vi.fn() }));
vi.mock('@/lib/analytics/posthog-server', () => ({ captureServerEvent: vi.fn() }));
vi.mock('@/lib/loyalty/purchase', () => ({ finalizeLoyaltyPurchase: mocks.finalize }));
vi.mock('@/lib/loyalty/redemption', () => ({ releaseRedemption: vi.fn() }));
vi.mock('@/lib/loyalty/ledger', () => ({ lockAccount: vi.fn() }));

import { handlePaymentSuccess } from './paymentService';

const current = {
  id: 'order', orderNumber: 'TCG-1', paymentStatus: 'PENDING_PAYMENT',
  email: 'customer@example.test', fullName: 'Cliente', phone: '123',
  totalAmount: 10, items: [{ id: 'product', quantity: 1, price: 10 }],
  shippingAddress: 'Calle', shippingPostalCode: '28001', shippingCity: 'Madrid',
  shippingLocality: 'Madrid', shippingProvince: 'Madrid', shippingMode: 'IMMEDIATE',
  status: 'PROCESSING', loyaltyPurchase: null, loyaltyRedemption: null,
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.transaction.mockImplementation((fn) => fn({
    $queryRaw: vi.fn(),
    order: { findUnique: mocks.find, update: mocks.update },
    product: { updateMany: mocks.stock },
  }));
  mocks.stock.mockResolvedValue({ count: 1 });
  mocks.update.mockResolvedValue({ ...current, paymentStatus: 'PAID' });
  mocks.emails.mockResolvedValue(undefined);
});

describe('payment stock deduction', () => {
  it.each([true, false])('deducts stock only when not previously reserved (reserved=%s)', async (reserved) => {
    mocks.find.mockResolvedValue({ ...current, stockReservedAt: reserved ? new Date() : null });
    await handlePaymentSuccess({ orderId: 'order', orderNumber: 'TCG-1', paymentAmount: 1000, paymentCurrency: 'EUR' });
    expect(mocks.stock).toHaveBeenCalledTimes(reserved ? 0 : 1);
    expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ paymentStatus: 'PAID' }),
    }));
  });
});
