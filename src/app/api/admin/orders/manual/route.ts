import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { db } from '@/lib/db';
import { isAdminAuthenticated } from '@/lib/admin-auth';
import { captureServerError } from '@/lib/observability/sentry';
import { calculateSubtotal } from '@/lib/shipping/free-shipping';
import { isPreorderProduct } from '@/lib/products/state';

class OrderInputError extends Error {}

type RetailVariant = 'SEALED' | 'LIVE_OPENING';

function isRetailVariant(value: unknown): value is RetailVariant {
  return value === 'SEALED' || value === 'LIVE_OPENING';
}

// Live-opening cart/order lines carry a `_live` suffix; both variants share the base product's stock.
function cartLineId(productId: string, variant: RetailVariant): string {
  return variant === 'LIVE_OPENING' ? `${productId}_live` : productId;
}

function readText(value: unknown, maxLength: number): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > maxLength) {
    throw new OrderInputError('Completa todos los datos de contacto y envío.');
  }
  return value.trim();
}

export async function POST(request: NextRequest) {
  if (!isAdminAuthenticated(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const body: unknown = await request.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new OrderInputError('Pedido inválido.');
    const input = body as Record<string, unknown>;
    const userId = readText(input.userId, 255);
    const fullName = readText(input.fullName, 255);
    const phone = readText(input.phone, 20);
    const shippingAddress = readText(input.shippingAddress, 1000);
    const shippingPostalCode = readText(input.shippingPostalCode, 20);
    const shippingCity = readText(input.shippingCity, 255);
    const shippingLocality = readText(input.shippingLocality, 255);
    const shippingProvince = readText(input.shippingProvince, 255);
    if (typeof input.paid !== 'boolean' || typeof input.shippingCost !== 'number' ||
        !Number.isFinite(input.shippingCost) || input.shippingCost < 0 || input.shippingCost > 9999999 ||
        !new Prisma.Decimal(input.shippingCost).mul(100).isInteger()) {
      throw new OrderInputError('Pago o coste de envío inválido.');
    }
    const paid = input.paid;
    const shippingCost = input.shippingCost;
    if (!Array.isArray(input.items) || input.items.length === 0 || input.items.length > 100) {
      throw new OrderInputError('Selecciona al menos un producto.');
    }
    const items = input.items.map((item: unknown) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) throw new OrderInputError('Producto inválido.');
      const line = item as Record<string, unknown>;
      const variant = line.variant ?? 'SEALED';
      if (!isRetailVariant(variant)) throw new OrderInputError('Variante no válida.');
      if (typeof line.productId !== 'string' || !line.productId || line.productId.length > 255 ||
          line.productId.endsWith('_live') ||
          typeof line.quantity !== 'number' || !Number.isSafeInteger(line.quantity) ||
          line.quantity < 1 || line.quantity > 10000) {
        throw new OrderInputError('Producto o cantidad inválidos.');
      }
      return { productId: line.productId, variant, quantity: line.quantity };
    }).sort((a, b) => cartLineId(a.productId, a.variant).localeCompare(cartLineId(b.productId, b.variant)));
    if (new Set(items.map((item) => cartLineId(item.productId, item.variant))).size !== items.length) {
      throw new OrderInputError('Un producto no puede aparecer más de una vez con la misma variante.');
    }

    const order = await db.$transaction(async (tx) => {
      const customer = await tx.user.findUnique({ where: { id: userId }, select: { id: true, email: true } });
      if (!customer) throw new OrderInputError('Cliente no encontrado.');
      const products = await tx.product.findMany({
        where: { id: { in: items.map((item) => item.productId) } },
        select: {
          id: true, name: true, price: true, liveOpeningPrice: true, discountPercentage: true,
          imageUrl: true, releaseDate: true,
        },
      });
      const snapshots = [];
      for (const item of items) {
        const product = products.find((candidate) => candidate.id === item.productId);
        if (!product) throw new OrderInputError('Uno de los productos ya no existe.');
        const basePrice = item.variant === 'LIVE_OPENING' ? product.liveOpeningPrice : product.price;
        if (basePrice == null) throw new OrderInputError(`${product.name} no tiene precio de apertura en directo.`);
        const updated = await tx.product.updateMany({
          where: { id: product.id, stock: { gte: item.quantity } },
          data: { stock: { decrement: item.quantity } },
        });
        if (updated.count !== 1) throw new OrderInputError(`Stock insuficiente: ${product.name}.`);
        snapshots.push({
          id: cartLineId(product.id, item.variant),
          name: product.name,
          quantity: item.quantity,
          price: Number(basePrice),
          discountPercentage: product.discountPercentage === null ? null : Number(product.discountPercentage),
          imageUrl: product.imageUrl,
          releaseDate: product.releaseDate?.toISOString() ?? null,
          isPreorder: isPreorderProduct(product.releaseDate),
        });
      }
      const total = Math.round((calculateSubtotal(snapshots) + shippingCost) * 100) / 100;
      if (!Number.isFinite(total) || total < 0 || total > 9999999999.99 || (!paid && total < 0.01)) {
        throw new OrderInputError('El importe total del pedido no es válido.');
      }
      const sequence = await tx.sequence.upsert({
        where: { name: 'ORDER' },
        create: { name: 'ORDER', value: 1 },
        update: { value: { increment: 1 } },
      });
      const now = new Date();
      const orderNumber = `TCG-${now.toISOString().slice(0, 10).replace(/-/g, '')}-${String(sequence.value).padStart(6, '0')}`;
      return tx.order.create({
        data: {
          orderNumber, userId: customer.id, email: customer.email, fullName, phone,
          shippingAddress, shippingPostalCode, shippingCity, shippingLocality, shippingProvince,
          totalAmount: new Prisma.Decimal(total), items: snapshots,
          paymentProvider: 'manual', paymentStatus: paid ? 'PAID' : 'PENDING_PAYMENT',
          paymentAmount: paid ? new Prisma.Decimal(total) : null,
          paymentCurrency: paid ? 'EUR' : null,
          paymentPaidAt: paid ? now : null,
          stockReservedAt: now,
        },
        select: { id: true, orderNumber: true },
      });
    });
    return NextResponse.json(order, { status: 201 });
  } catch (error) {
    if (error instanceof OrderInputError) return NextResponse.json({ error: error.message }, { status: 400 });
    if (error instanceof SyntaxError) return NextResponse.json({ error: 'Pedido inválido.' }, { status: 400 });
    captureServerError({ error, module: 'admin_manual_order_api', request });
    return NextResponse.json({ error: 'No se pudo crear el pedido.' }, { status: 500 });
  }
}
