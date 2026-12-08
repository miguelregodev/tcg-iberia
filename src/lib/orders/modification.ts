import { isPreorderProduct } from '@/lib/products/state';
import { calculateSubtotal, type PricedItem } from '@/lib/shipping/free-shipping';
import { getOrderItemVariant, type OrderItemSnapshot } from './items';

export const MAX_MODIFIED_LINE_QUANTITY = 10000;
const MAX_LINES = 100;

export class OrderModificationError extends Error {
  constructor(message: string, readonly status: 400 | 404 | 409 = 400) {
    super(message);
  }
}

export interface RequestedLine {
  productId: string;
  quantity: number;
}

export interface CatalogProduct {
  id: string;
  name: string;
  price: number;
  discountPercentage: number | null;
  imageUrl: string | null;
  releaseDate: Date | null;
}

export interface ModifiableOrderState {
  paymentStatus: string;
  status: string;
  shipmentId: string | null;
  loyaltyPurchase: unknown;
  loyaltyRedemption: unknown;
  loyaltyReward: unknown;
  partyParticipation: unknown;
}

export interface OrderModificationPlan {
  newItems: OrderItemSnapshot[];
  newTotal: number;
  /** Units to take from stock (positive) or return to stock (negative), keyed by product id. */
  stockDeltas: Map<string, number>;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function calculateModificationTotals(items: PricedItem[], totalAmount: number, newItems: PricedItem[]) {
  const shippingCost = round2(totalAmount - calculateSubtotal(items));
  return { shippingCost, newTotal: round2(calculateSubtotal(newItems) + shippingCost) };
}

export function getModificationBlockReason(order: ModifiableOrderState): string | null {
  if (order.paymentStatus !== 'PAID') return 'Solo se pueden modificar pedidos pagados.';
  if (order.status !== 'PROCESSING') return 'Solo se pueden modificar pedidos en preparación.';
  if (order.shipmentId) return 'El pedido está incluido en un envío agrupado.';
  if (order.loyaltyPurchase || order.loyaltyRedemption || order.loyaltyReward) {
    return 'El pedido tiene operaciones de fidelización asociadas.';
  }
  if (order.partyParticipation) return 'El pedido está asociado a una party.';
  return null;
}

export function parseRequestedLines(value: unknown): RequestedLine[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_LINES) {
    throw new OrderModificationError('Selecciona al menos un producto.');
  }
  const lines = value.map((item): RequestedLine => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new OrderModificationError('Producto inválido.');
    }
    const { productId, quantity } = item as Record<string, unknown>;
    // Live-opening lines are preserved as-is and cannot be selected for modification.
    if (typeof productId !== 'string' || !productId || productId.length > 255 || productId.endsWith('_live') ||
        typeof quantity !== 'number' || !Number.isSafeInteger(quantity) ||
        quantity < 1 || quantity > MAX_MODIFIED_LINE_QUANTITY) {
      throw new OrderModificationError('Producto o cantidad inválidos.');
    }
    return { productId, quantity };
  });
  if (new Set(lines.map((line) => line.productId)).size !== lines.length) {
    throw new OrderModificationError('Un producto no puede aparecer más de una vez.');
  }
  return lines;
}

export function planOrderModification(input: {
  items: OrderItemSnapshot[];
  totalAmount: number;
  originalTotal: number;
  requested: RequestedLine[];
  products: Map<string, CatalogProduct>;
}): OrderModificationPlan {
  const { items, requested, products } = input;
  const requestedQuantity = new Map(requested.map((line) => [line.productId, line.quantity]));
  const currentQuantity = new Map<string, number>();
  for (const item of items) {
    if (getOrderItemVariant(item) === 'sealed') currentQuantity.set(item.id, item.quantity);
  }

  // Existing lines keep their original snapshot (and therefore the price paid).
  const newItems: OrderItemSnapshot[] = items.flatMap((item) => {
    if (getOrderItemVariant(item) === 'live') return [item];
    const quantity = requestedQuantity.get(item.id);
    return quantity === undefined ? [] : [{ ...item, quantity }];
  });

  for (const line of requested) {
    if (currentQuantity.has(line.productId)) continue;
    const product = products.get(line.productId);
    if (!product) throw new OrderModificationError('Uno de los productos ya no existe.');
    newItems.push({
      id: product.id,
      name: product.name,
      quantity: line.quantity,
      price: Number(product.price),
      discountPercentage: product.discountPercentage ?? undefined,
      imageUrl: product.imageUrl ?? undefined,
      releaseDate: product.releaseDate?.toISOString() ?? null,
      isPreorder: isPreorderProduct(product.releaseDate),
    });
  }

  if (newItems.length === 0) throw new OrderModificationError('El pedido debe conservar al menos un producto.');

  const { newTotal } = calculateModificationTotals(items, input.totalAmount, newItems);
  if (!Number.isFinite(newTotal) || newTotal < 0) {
    throw new OrderModificationError('El importe total del pedido no es válido.');
  }
  if (!Number.isFinite(input.originalTotal) || Math.round(newTotal * 100) !== Math.round(input.originalTotal * 100)) {
    throw new OrderModificationError('El nuevo total debe coincidir con el total original del pedido.');
  }

  const stockDeltas = new Map<string, number>();
  for (const id of new Set([...currentQuantity.keys(), ...requestedQuantity.keys()])) {
    const delta = (requestedQuantity.get(id) ?? 0) - (currentQuantity.get(id) ?? 0);
    if (delta !== 0) stockDeltas.set(id, delta);
  }

  return { newItems, newTotal, stockDeltas };
}
