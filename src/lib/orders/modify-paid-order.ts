import { Prisma } from '@prisma/client';
import { db } from '@/lib/db';
import { dispatchB2bStockAlerts } from '@/lib/b2b/stock-alerts';
import type { OrderItemSnapshot } from './items';
import {
  getModificationBlockReason,
  OrderModificationError,
  planOrderModification,
  type CatalogProduct,
  type RequestedLine,
} from './modification';

export async function modifyPaidOrder(orderId: string, requested: RequestedLine[], actor: string) {
  const { result, restocked } = await db.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "Order" WHERE id = ${orderId} FOR UPDATE`;
    if (locked.length === 0) throw new OrderModificationError('Pedido no encontrado.', 404);

    const order = await tx.order.findUniqueOrThrow({
      where: { id: orderId },
      select: {
        paymentStatus: true, status: true, shipmentId: true, items: true, totalAmount: true, stockReservedAt: true,
        loyaltyPurchase: { select: { id: true } },
        loyaltyRedemption: { select: { id: true } },
        loyaltyReward: { select: { id: true } },
        partyParticipation: { select: { id: true } },
        modifications: {
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          take: 1,
          select: { previousTotal: true },
        },
      },
    });

    const blockReason = getModificationBlockReason(order);
    if (blockReason) throw new OrderModificationError(blockReason, 409);

    const productRows = await tx.product.findMany({
      where: { id: { in: requested.map((line) => line.productId) } },
      select: { id: true, name: true, price: true, discountPercentage: true, imageUrl: true, releaseDate: true },
    });
    const products = new Map<string, CatalogProduct>(
      productRows.map((product) => [product.id, { ...product, price: Number(product.price), discountPercentage: product.discountPercentage === null ? null : Number(product.discountPercentage) }]),
    );

    const previousItems = order.items as unknown as OrderItemSnapshot[];
    const plan = planOrderModification({
      items: previousItems,
      totalAmount: Number(order.totalAmount),
      originalTotal: Number(order.modifications[0]?.previousTotal ?? order.totalAmount),
      requested,
      products,
    });

    const restocked: string[] = [];
    if (order.stockReservedAt) {
      for (const [productId, delta] of plan.stockDeltas) {
        if (delta > 0) {
          const updated = await tx.product.updateMany({
            where: { id: productId, stock: { gte: delta } },
            data: { stock: { decrement: delta } },
          });
          if (updated.count !== 1) {
            throw new OrderModificationError(`Stock insuficiente: ${products.get(productId)?.name ?? productId}.`, 409);
          }
        } else {
          const updated = await tx.product.updateMany({
            where: { id: productId },
            data: { stock: { increment: -delta } },
          });
          if (updated.count) restocked.push(productId);
        }
      }
    }

    const previousTotal = order.totalAmount;
    const newTotal = new Prisma.Decimal(plan.newTotal);
    await tx.order.update({
      where: { id: orderId },
      data: {
        items: plan.newItems as unknown as Prisma.InputJsonValue,
        totalAmount: newTotal,
      },
    });
    await tx.orderModification.create({
      data: {
        orderId,
        previousItems: previousItems as unknown as Prisma.InputJsonValue,
        newItems: plan.newItems as unknown as Prisma.InputJsonValue,
        previousTotal,
        newTotal,
        actor,
      },
    });

    return {
      result: { previousTotal: Number(previousTotal), newTotal: plan.newTotal, items: plan.newItems },
      restocked,
    };
  });
  for (const productId of restocked) await dispatchB2bStockAlerts(productId);
  return result;
}
