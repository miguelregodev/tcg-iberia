import { Prisma } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  enabled: vi.fn(),
  config: vi.fn(),
  account: vi.fn(),
  spend: vi.fn(),
}));
vi.mock('./local-preview', () => ({ isLoyaltyCheckoutEnabled: mocks.enabled }));
vi.mock('./spending', () => ({ getQualifyingSpend: mocks.spend }));
vi.mock('@/lib/db', () => ({
  db: {
    loyaltyProgramConfig: { findUnique: mocks.config },
    loyaltyAccount: { findUnique: mocks.account },
  },
}));

import { getProductPointsEstimate, pointsToEuros, productUnitGross } from './product-points';
import { finalizeLoyaltyPurchase } from './purchase';
import { calculateSubtotal } from '@/lib/shipping/free-shipping';

const tiers = [
  { name: 'Principiante', threshold: new Prisma.Decimal(0), multiplier: new Prisma.Decimal(1) },
  { name: 'Avanzado', threshold: new Prisma.Decimal(500), multiplier: new Prisma.Decimal('1.25') },
  { name: 'Experto', threshold: new Prisma.Decimal(1000), multiplier: new Prisma.Decimal('1.5') },
];
const config = (overrides: Record<string, unknown> = {}) => ({
  enabled: true,
  baseRate: new Prisma.Decimal(1),
  pointsPerEuro: new Prisma.Decimal(100),
  evaluationDays: 60,
  expirationMonths: 12,
  tiers,
  ...overrides,
});
const product = { price: 125, liveOpeningPrice: null, discountPercentage: null };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.enabled.mockReturnValue(true);
  mocks.config.mockResolvedValue(config());
  mocks.account.mockResolvedValue({ id: 'account' });
  mocks.spend.mockResolvedValue(new Prisma.Decimal(0));
});

describe('getProductPointsEstimate', () => {
  it('gives anonymous visitors the lowest tier without touching customer data', async () => {
    expect(await getProductPointsEstimate(product, null)).toEqual({
      tierName: 'Principiante', personalized: false,
      sealed: { points: 125, value: '1.25' }, live: null,
    });
    expect(mocks.account).not.toHaveBeenCalled();
    expect(mocks.spend).not.toHaveBeenCalled();
  });

  it('uses the qualifying spend of a lowest-tier customer', async () => {
    mocks.spend.mockResolvedValue(new Prisma.Decimal('499.99'));
    const now = new Date('2026-11-29T12:00:00Z');
    const estimate = await getProductPointsEstimate(product, 'customer', now);
    expect(estimate).toMatchObject({ tierName: 'Principiante', personalized: true, sealed: { points: 125, value: '1.25' } });
    expect(mocks.spend).toHaveBeenCalledWith(expect.anything(), {
      userId: 'customer', accountId: 'account', at: now, evaluationDays: 60,
    });
  });

  it.each([
    ['500', 'Avanzado', 156, '1.56'],
    ['1500', 'Experto', 187, '1.87'],
  ])('applies the tier multiplier for spend %s', async (spend, tierName, points, value) => {
    mocks.spend.mockResolvedValue(new Prisma.Decimal(spend));
    expect(await getProductPointsEstimate(product, 'customer')).toMatchObject({
      tierName, personalized: true, sealed: { points, value },
    });
  });

  it('does not create a loyalty account for customers without one', async () => {
    mocks.account.mockResolvedValue(null);
    await getProductPointsEstimate(product, 'new-customer');
    expect(mocks.spend).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ accountId: null }));
  });

  it('applies product discounts and estimates the live-opening variant separately', async () => {
    mocks.spend.mockResolvedValue(new Prisma.Decimal(1000));
    const estimate = await getProductPointsEstimate({ price: 59.99, liveOpeningPrice: 49.99, discountPercentage: 15 }, 'customer');
    // 59.99 * 0.85 = 50.9915 → 50.99 € → x1.5 = 76.485 → 76
    // 49.99 * 0.85 = 42.4915 → 42.49 € → x1.5 = 63.735 → 63
    expect(estimate?.sealed).toEqual({ points: 76, value: '0.76' });
    expect(estimate?.live).toEqual({ points: 63, value: '0.63' });
  });

  it('uses the configured base rate and conversion, never fixed values', async () => {
    mocks.config.mockResolvedValue(config({ baseRate: new Prisma.Decimal(2), pointsPerEuro: new Prisma.Decimal(30) }));
    // 125 € x2 = 250 points; 250 / 30 = 8.333 → 8.33 €
    expect((await getProductPointsEstimate(product, null))?.sealed).toEqual({ points: 250, value: '8.33' });
  });

  it('returns nothing when customers cannot earn points', async () => {
    mocks.enabled.mockReturnValue(false);
    expect(await getProductPointsEstimate(product, null)).toBeNull();
    expect(mocks.config).not.toHaveBeenCalled();
    mocks.enabled.mockReturnValue(true);
    mocks.config.mockResolvedValue(config({ enabled: false }));
    expect(await getProductPointsEstimate(product, 'customer')).toBeNull();
    mocks.config.mockResolvedValue(null);
    expect(await getProductPointsEstimate(product, null)).toBeNull();
  });
});

describe('rounding', () => {
  it('rounds the unit price to cents like the checkout total', () => {
    expect(productUnitGross(99.99, null).toString()).toBe('99.99');
    expect(productUnitGross(19.99, 15).toString()).toBe('16.99');
    expect(productUnitGross(10, 33).toString()).toBe('6.7');
    expect(productUnitGross(4.99, 0).toString()).toBe('4.99');
  });

  it('drops fractional points once and rounds the euro value down', async () => {
    mocks.spend.mockResolvedValue(new Prisma.Decimal(500));
    // 99.99 x1.25 = 124.9875 → 124 points → 1.24 €
    expect((await getProductPointsEstimate({ ...product, price: 99.99 }, 'customer'))?.sealed).toEqual({ points: 124, value: '1.24' });
    expect(pointsToEuros('2', '3').toFixed(2)).toBe('0.66');
  });

  it('earns no points on amounts below one point', async () => {
    expect((await getProductPointsEstimate({ ...product, price: 0.5 }, null))?.sealed).toEqual({ points: 0, value: '0.00' });
  });
});

/** Minimal transaction for the real award path of a paid one-unit order without shipping. */
function awardTransaction(productGross: Prisma.Decimal) {
  const rewardCreate = vi.fn(async ({ data }: { data: Record<string, unknown> }) => data);
  const tx = {
    loyaltyPurchase: {
      findUnique: async () => ({
        userId: 'customer', productGross, shippingGross: new Prisma.Decimal(0), eligibleSpend: new Prisma.Decimal(0),
      }),
    },
    order: { findUniqueOrThrow: async () => ({ paymentStatus: 'PAID', paymentPaidAt: new Date(), status: 'PROCESSING' }) },
    $queryRaw: async () => [],
    loyaltyProgramConfig: { findUniqueOrThrow: async () => config() },
    loyaltyAccount: { upsert: async () => ({ id: 'account' }) },
    loyaltyOrderReward: { findUnique: async () => null, create: rewardCreate },
    loyaltyRedemption: { findUnique: async () => null },
    loyaltyTransaction: {
      aggregate: async () => ({ _sum: { points: null } }),
      create: async ({ data }: { data: Record<string, unknown> }) => ({ id: 'entry', ...data }),
    },
    loyaltyPointsLot: { findMany: async () => [], create: async () => ({}) },
  };
  return { tx: tx as unknown as Prisma.TransactionClient, rewardCreate };
}

describe('consistency with the points actually awarded', () => {
  it.each([
    [125, null, '0'],
    [99.99, null, '500'],
    [59.99, 15, '1000'],
    [19.99, 33, '750'],
    [1234.56, 7.5, '1500'],
    [0.99, null, '0'],
  ])('price %s, discount %s, spend %s', async (price, discountPercentage, spend) => {
    mocks.spend.mockResolvedValue(new Prisma.Decimal(spend));
    const estimate = await getProductPointsEstimate({ price, liveOpeningPrice: null, discountPercentage }, 'customer');

    // Amount the payment route stores for this cart (see redsys/create): cart subtotal rounded to cents.
    const subtotal = calculateSubtotal([{ price, quantity: 1, discountPercentage }]);
    const { tx, rewardCreate } = awardTransaction(new Prisma.Decimal(Math.round(subtotal * 100)).dividedBy(100));
    await finalizeLoyaltyPurchase(tx, 'order');

    const awarded = rewardCreate.mock.calls[0][0].data;
    expect(estimate?.tierName).toBe(awarded.tierName);
    expect(estimate?.sealed.points).toBe((awarded.pointsEarned as Prisma.Decimal).toNumber());
  });
});
