import { Prisma } from '@prisma/client';
import { db } from '@/lib/db';
import { getDiscountedUnitPrice } from '@/lib/shipping/free-shipping';
import { calculateEarnedPoints, determineTier, type DecimalInput } from './calculations';
import { isLoyaltyCheckoutEnabled } from './local-preview';
import { getQualifyingSpend } from './spending';

/** Retail prices only; B2B prices never reach this module. */
export interface ProductPointsPriceInput {
  price: number;
  liveOpeningPrice: number | null;
  discountPercentage: number | null;
}

export interface PointsEstimate {
  /** Whole points, as awarded by calculateEarnedPoints. */
  points: number;
  /** Euro value with two decimals, e.g. "1.25". */
  value: string;
}

export interface ProductPointsEstimate {
  tierName: string;
  personalized: boolean;
  sealed: PointsEstimate;
  /** "Apertura en Directo" variant, priced separately; null when not offered. */
  live: PointsEstimate | null;
}

interface EarningConfig {
  baseRate: DecimalInput;
  pointsPerEuro: DecimalInput;
}

/**
 * Gross amount charged at checkout for one unit: the discounted unit price
 * rounded to cents, exactly as the cart subtotal and payment total do.
 */
export function productUnitGross(price: number, discountPercentage: number | null): Prisma.Decimal {
  const unit = getDiscountedUnitPrice({ price, discountPercentage });
  return new Prisma.Decimal(Math.round(unit * 100)).dividedBy(100);
}

/** Redemption value of the points, rounded down to the cent like the rewards page. */
export function pointsToEuros(points: DecimalInput, pointsPerEuro: DecimalInput): Prisma.Decimal {
  return new Prisma.Decimal(points).dividedBy(pointsPerEuro).toDecimalPlaces(2, Prisma.Decimal.ROUND_DOWN);
}

function estimate(gross: Prisma.Decimal, config: EarningConfig, multiplier: DecimalInput): PointsEstimate {
  const points = calculateEarnedPoints(gross, config.baseRate, multiplier);
  return { points: points.toNumber(), value: pointsToEuros(points, config.pointsPerEuro).toFixed(2) };
}

/**
 * Points for buying one unit of the product at the given tier. Shipping is
 * not known on the product page, so it is excluded: the order can only earn
 * the same or more.
 */
export function estimateProductPoints(
  product: ProductPointsPriceInput,
  config: EarningConfig,
  tier: { name: string; multiplier: DecimalInput },
  personalized: boolean,
): ProductPointsEstimate {
  return {
    tierName: tier.name,
    personalized,
    sealed: estimate(productUnitGross(product.price, product.discountPercentage), config, tier.multiplier),
    live: product.liveOpeningPrice != null
      ? estimate(productUnitGross(product.liveOpeningPrice, product.discountPercentage), config, tier.multiplier)
      : null,
  };
}

/**
 * Read-only estimate. Without a user it uses the lowest tier (what a newly
 * registered customer earns). With a customer it resolves the tier exactly
 * like finalizeLoyaltyPurchase: qualifying spend in the evaluation window.
 * Returns null when customers cannot earn points.
 */
export async function getProductPointsEstimate(
  product: ProductPointsPriceInput,
  userId: string | null,
  now: Date = new Date(),
): Promise<ProductPointsEstimate | null> {
  if (!isLoyaltyCheckoutEnabled()) return null;
  const config = await db.loyaltyProgramConfig.findUnique({
    where: { id: 'default' },
    include: { tiers: { orderBy: { position: 'asc' } } },
  });
  if (!config?.enabled || config.tiers.length === 0) return null;

  let spend: DecimalInput = '0';
  if (userId) {
    // Never create the account here: browsing must not write to the ledger.
    const account = await db.loyaltyAccount.findUnique({ where: { userId }, select: { id: true } });
    spend = await getQualifyingSpend(db, {
      userId,
      accountId: account?.id ?? null,
      at: now,
      evaluationDays: config.evaluationDays,
    });
  }
  return estimateProductPoints(product, config, determineTier(config.tiers, spend), userId !== null);
}
