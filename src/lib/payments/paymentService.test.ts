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

describe('payment confirmation with points', () => {
  it('can commit a slow redemption and sends confirmation only after commit, once', async () => {
    const loyaltyOrder = {
      ...current,
      totalAmount: 9,
      loyaltyPurchase: { userId: 'customer', shippingGross: 0 },
      loyaltyRedemption: { discountGross: 1 },
    };
    const paid = { ...loyaltyOrder, paymentStatus: 'PAID' };
    const payment = { orderId: 'order', orderNumber: 'TCG-1', paymentAmount: 900, paymentCurrency: 'EUR' };
    mocks.find.mockResolvedValueOnce(loyaltyOrder).mockResolvedValueOnce(paid);
    mocks.update.mockResolvedValue(paid);

    // Emulate the time Prisma spends in the transaction while settling the redemption.
    const runTransaction = mocks.transaction.getMockImplementation()!;
    let elapsed = 0;
    mocks.finalize.mockImplementation(() => { elapsed = 6_000; });
    mocks.transaction.mockImplementationOnce(async (fn, options?: { timeout?: number }) => {
      const order = await runTransaction(fn);
      expect(mocks.emails).not.toHaveBeenCalled();
      if (elapsed > (options?.timeout ?? 5_000)) throw new Error('Transaction expired');
      return order;
    });

    await expect(handlePaymentSuccess(payment)).resolves.toMatchObject({ paymentStatus: 'PAID' });
    await handlePaymentSuccess(payment);

    expect(mocks.finalize).toHaveBeenCalledTimes(1);
    expect(mocks.update).toHaveBeenCalledTimes(1);
    expect(mocks.emails).toHaveBeenCalledTimes(1);
    expect(mocks.emails).toHaveBeenCalledWith(expect.objectContaining({
      paymentStatus: 'paid',
      totalAmount: 9,
      loyaltyDiscount: 1,
    }));
  });
});
