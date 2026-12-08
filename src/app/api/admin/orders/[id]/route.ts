import { NextRequest, NextResponse } from 'next/server';
import type { Prisma } from '@prisma/client';
import { db } from '@/lib/db';
import { isAdminAuthenticated } from '@/lib/admin-auth';
import { captureServerError } from '@/lib/observability/sentry';
import { getModificationBlockReason } from '@/lib/orders/modification';

const MAX_COMMENTS_LENGTH = 5000;

const detailSelect = {
  id: true,
  orderNumber: true,
  createdAt: true,
  status: true,
  paymentStatus: true,
  paymentProvider: true,
  paymentAmount: true,
  paymentPaidAt: true,
  redsysOrderId: true,
  redsysTransactionId: true,
  redsysAuthCode: true,
  stockReservedAt: true,
  totalAmount: true,
  items: true,
  comments: true,
  userId: true,
  fullName: true,
  email: true,
  phone: true,
  shippingAddress: true,
  shippingPostalCode: true,
  shippingCity: true,
  shippingLocality: true,
  shippingProvince: true,
  shippingMode: true,
  shipmentId: true,
  shipment: {
    select: {
      shipmentNumber: true,
      paymentStatus: true,
      shippingCost: true,
      merchandiseTotal: true,
      orders: { select: { id: true, orderNumber: true } },
    },
  },
  partyParticipation: { select: { id: true } },
  loyaltyPurchase: { select: { id: true } },
  loyaltyRedemption: { select: { id: true } },
  loyaltyReward: { select: { id: true } },
  modifications: {
    orderBy: [{ createdAt: 'desc' as const }, { id: 'desc' as const }],
    select: { id: true, createdAt: true, previousItems: true, newItems: true, previousTotal: true, newTotal: true, actor: true },
  },
} satisfies Prisma.OrderSelect;

function findOrderDetail(id: string) {
  return db.order.findUnique({ where: { id }, select: detailSelect });
}

type OrderDetailRow = NonNullable<Awaited<ReturnType<typeof findOrderDetail>>>;

function serializeDetail(order: OrderDetailRow) {
  const { modifications, shipment, partyParticipation, loyaltyPurchase, loyaltyRedemption, loyaltyReward, ...rest } = order;
  return {
    ...rest,
    totalAmount: Number(order.totalAmount),
    originalTotal: Number(modifications[modifications.length - 1]?.previousTotal ?? order.totalAmount),
    paymentAmount: order.paymentAmount === null ? null : Number(order.paymentAmount),
    shipment: shipment
      ? {
          shipmentNumber: shipment.shipmentNumber,
          paymentStatus: shipment.paymentStatus,
          shippingCost: Number(shipment.shippingCost),
          merchandiseTotal: Number(shipment.merchandiseTotal),
          orders: shipment.orders,
        }
      : null,
    modificationBlockReason: getModificationBlockReason({
      paymentStatus: order.paymentStatus,
      status: order.status,
      shipmentId: order.shipmentId,
      loyaltyPurchase,
      loyaltyRedemption,
      loyaltyReward,
      partyParticipation,
    }),
    modifications: modifications.map((modification) => ({
      id: modification.id,
      createdAt: modification.createdAt,
      previousItems: modification.previousItems,
      newItems: modification.newItems,
      previousTotal: Number(modification.previousTotal),
      newTotal: Number(modification.newTotal),
      actor: modification.actor,
    })),
  };
}

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  if (!isAdminAuthenticated(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  try {
    const { id } = await context.params;
    const order = await findOrderDetail(id);
    if (!order) return NextResponse.json({ error: 'Pedido no encontrado.' }, { status: 404 });
    return NextResponse.json(serializeDetail(order));
  } catch (error) {
    captureServerError({ error, module: 'admin_order_detail_api', request });
    return NextResponse.json({ error: 'No se pudo cargar el pedido.' }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  if (!isAdminAuthenticated(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  try {
    const { id } = await context.params;
    const body: unknown = await request.json();
    const comments = body && typeof body === 'object' ? (body as Record<string, unknown>).comments : undefined;
    if (comments !== null && typeof comments !== 'string') {
      return NextResponse.json({ error: 'Comentarios inválidos.' }, { status: 400 });
    }
    const normalized = typeof comments === 'string' && comments.trim() ? comments.trim() : null;
    if (normalized && normalized.length > MAX_COMMENTS_LENGTH) {
      return NextResponse.json({ error: `Los comentarios no pueden superar ${MAX_COMMENTS_LENGTH} caracteres.` }, { status: 400 });
    }
    const updated = await db.order.updateMany({ where: { id }, data: { comments: normalized } });
    if (updated.count !== 1) return NextResponse.json({ error: 'Pedido no encontrado.' }, { status: 404 });
    const order = await findOrderDetail(id);
    return NextResponse.json(order ? serializeDetail(order) : null);
  } catch (error) {
    if (error instanceof SyntaxError) return NextResponse.json({ error: 'Comentarios inválidos.' }, { status: 400 });
    captureServerError({ error, module: 'admin_order_comments_api', request });
    return NextResponse.json({ error: 'No se pudieron guardar los comentarios.' }, { status: 500 });
  }
}
