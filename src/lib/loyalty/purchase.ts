import { Prisma } from '@prisma/client';
import { calculateEarnedPoints, determineTier } from './calculations';
import { calculateExpiration } from './expiration';
import { expireLots, ledgerBalance, lockAccount, LoyaltyOperationError } from './ledger';
import { isLoyaltyCheckoutEnabled } from './local-preview';
import { settleRedemption } from './redemption';
import { getQualifyingSpend } from './spending';

type Tx = Prisma.TransactionClient;
const INELIGIBLE_ORDER_STATUSES = ['CANCELLED', 'FAILED', 'DEVUELTO'];

async function getLockedProgramConfig(tx: Tx) {
  await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "LoyaltyProgramConfig" WHERE "id" = 'default' FOR SHARE`);
  return tx.loyaltyProgramConfig.findUniqueOrThrow({
    where: { id: 'default' },
    include: { tiers: { orderBy: { position: 'asc' } } },
  });
}

/** Call inside the transaction that confirms payment, with the order locked. */
export async function finalizeLoyaltyPurchase(tx: Tx, orderId: string) {
  const purchase = await tx.loyaltyPurchase.findUnique({ where: { orderId } });
  if (!purchase) return null;
  const order = await tx.order.findUniqueOrThrow({
    where: { id: orderId },
    select: { paymentStatus: true, paymentPaidAt: true, status: true },
  });
  if (order.paymentStatus !== 'PAID' || !order.paymentPaidAt || INELIGIBLE_ORDER_STATUSES.includes(order.status)) {
    throw new LoyaltyOperationError('El pago del pedido no está confirmado.');
  }
  const paidAt = order.paymentPaidAt;
  const config = await getLockedProgramConfig(tx);
  const accountId = await lockAccount(tx, purchase.userId);
  const existing = await tx.loyaltyOrderReward.findUnique({ where: { orderId } });
  if (existing) return existing;
  const redemption = await tx.loyaltyRedemption.findUnique({ where: { orderId }, select: { id: true, discountGross: true } });
  if (redemption) await settleRedemption(tx, orderId, paidAt);
  // The snapshot stores products after the points discount; points are earned on the order total before it.
  const orderTotal = purchase.productGross.plus(purchase.shippingGross).plus(redemption?.discountGross ?? 0);
  return awardOrderPoints(tx, config, {
    orderId,
    userId: purchase.userId,
    accountId,
    paidAt,
    awardedAt: paidAt,
    orderTotal,
    eligibleSpend: purchase.eligibleSpend,
    description: 'Puntos por compra',
  });
}

/** Call inside the transaction that finalizes the locked Party, with its paid participation order IDs. */
export async function awardPartyParticipationPoints(tx: Tx, orderIds: string[], completedAt: Date) {
  if (!isLoyaltyCheckoutEnabled()) return;
  const config = await getLockedProgramConfig(tx);
  if (!config.enabled) return;

  const orders = await tx.order.findMany({
    where: { id: { in: orderIds } },
    select: { id: true, userId: true, paymentAmount: true, paymentStatus: true, paymentPaidAt: true, status: true },
    // Concurrent party finalizations must lock overlapping loyalty accounts in the same order.
    orderBy: [{ userId: 'asc' }, { id: 'asc' }],
  });
  if (orders.length !== orderIds.length) throw new LoyaltyOperationError('Faltan pedidos de la Party.');
  for (const order of orders) {
    if (!order.userId || !order.paymentPaidAt || !order.paymentAmount?.greaterThan(0) ||
      order.paymentStatus !== 'PAID' || INELIGIBLE_ORDER_STATUSES.includes(order.status)) {
      throw new LoyaltyOperationError(`El pedido ${order.id} no tiene un pago de Party válido.`);
    }

    const accountId = await lockAccount(tx, order.userId);
    if (await tx.loyaltyOrderReward.findUnique({ where: { orderId: order.id } })) continue;
    await awardOrderPoints(tx, config, {
      orderId: order.id,
      userId: order.userId,
      accountId,
      paidAt: order.paymentPaidAt,
      awardedAt: completedAt,
      orderTotal: order.paymentAmount,
      eligibleSpend: new Prisma.Decimal(0),
      description: 'Puntos por participación en Party',
    });
  }
}

async function awardOrderPoints(
  tx: Tx,
  config: Awaited<ReturnType<typeof getLockedProgramConfig>>,
  input: {
    orderId: string;
    userId: string;
    accountId: string;
    paidAt: Date;
    awardedAt: Date;
    orderTotal: Prisma.Decimal;
    eligibleSpend: Prisma.Decimal;
    description: string;
  },
) {
  const { orderId, userId, accountId, paidAt, awardedAt, orderTotal, eligibleSpend, description } = input;
  const balance = await expireLots(tx, accountId, await ledgerBalance(tx, accountId), awardedAt);
  const priorSpend = await getQualifyingSpend(tx, {
    userId,
    accountId,
    at: awardedAt,
    evaluationDays: config.evaluationDays,
  });
  const tier = determineTier(config.tiers, priorSpend);
  const points = calculateEarnedPoints(orderTotal, config.baseRate, tier.multiplier);
  const reward = await tx.loyaltyOrderReward.create({
    data: {
      orderId,
      accountId,
      tierName: tier.name,
      multiplier: tier.multiplier,
      baseRate: config.baseRate,
      eligibleSpend,
      pointsEarned: points,
      paidAt,
    },
  });
  if (!points.isZero()) {
    const after = balance.plus(points);
    const availableAdded = Prisma.Decimal.max(after, 0).minus(Prisma.Decimal.max(balance, 0));
    const expiresAt = availableAdded.greaterThan(0) ? calculateExpiration(awardedAt, config.expirationMonths) : null;
    const entry = await tx.loyaltyTransaction.create({
      data: {
        accountId,
        orderId,
        type: 'PURCHASE_REWARD',
        points,
        balanceAfter: after,
        description: `${description} (${tier.name}, x${tier.multiplier.toString()})`,
        idempotencyKey: `purchase:${orderId}`,
        eligibleSpend,
        multiplier: tier.multiplier,
        expiresAt,
      },
    });
    if (expiresAt) {
      await tx.loyaltyPointsLot.create({
        data: { accountId, transactionId: entry.id, originalPoints: availableAdded, remainingPoints: availableAdded, expiresAt },
      });
    }
  }
  return reward;
}
