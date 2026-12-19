import type { Prisma } from '@prisma/client';
import type { B2bProductVariant } from '@/types';
import { B2bServiceError } from './errors';
import { isB2bVariant } from './variants';

interface InventoryLine {
  productId: string;
  variant?: B2bProductVariant | null;
  quantity: number;
  preorder?: boolean;
  custom?: boolean;
}

export async function auditInventoryAdjustment(
  tx: Prisma.TransactionClient,
  productId: string,
  previous: { stock: number; noShrinkStock: number },
  next: { stock: number; noShrinkStock: number },
  actor: string,
  variants: readonly B2bProductVariant[] = ['SEALED', 'NO_SHRINK'],
): Promise<void> {
  for (const variant of variants) {
    const field = variant === 'SEALED' ? 'stock' : 'noShrinkStock';
    const delta = next[field] - previous[field];
    if (delta !== 0) await tx.b2bInventoryMovement.create({
      data: { productId, variant, delta, reason: 'ADMIN_ADJUSTMENT', actor },
    });
  }
}

/**
 * Interactive-transaction limits for flows that touch inventory. Prisma's
 * defaults (2s wait / 5s run) are too tight for multi-line B2B orders when the
 * function and the database are in different regions.
 */
export const B2B_INVENTORY_TX_OPTIONS = { maxWait: 10_000, timeout: 30_000 } as const;

interface InventoryDelta {
  productId: string;
  variant: B2bProductVariant;
  /** Negative = take from stock (guarded), positive = give back. */
  delta: number;
}

function validLine(line: InventoryLine): { productId: string; variant: B2bProductVariant; quantity: number } {
  if (!Number.isInteger(line.quantity) || line.quantity <= 0) {
    throw new B2bServiceError('Cantidad de inventario inválida.', 422);
  }
  const variant = line.variant ?? 'SEALED';
  if (!isB2bVariant(variant)) throw new B2bServiceError('Variante inválida.', 422);
  return { productId: line.productId, variant, quantity: line.quantity };
}

/** Conditional updates re-check stock after acquiring PostgreSQL's row lock. */
async function applyInventoryDeltas(
  tx: Prisma.TransactionClient,
  deltas: InventoryDelta[],
  actor: string,
  orderId: string,
): Promise<string[]> {
  // Consistent product ordering prevents deadlocks for overlapping multi-line orders.
  const sorted = deltas
    .filter((d) => d.delta !== 0)
    .sort((a, b) => a.productId.localeCompare(b.productId) || a.variant.localeCompare(b.variant));
  for (const { productId, variant, delta } of sorted) {
    const field = variant === 'NO_SHRINK' ? 'noShrinkStock' : 'stock';
    const quantity = Math.abs(delta);
    const result = await tx.product.updateMany({
      where: { id: productId, ...(delta < 0 ? { visible: true, [field]: { gte: quantity } } : {}) },
      data: { [field]: delta < 0 ? { decrement: quantity } : { increment: quantity } },
    });
    if (result.count !== 1) {
      throw new B2bServiceError('Stock insuficiente o producto no disponible. Actualiza el carrito.', 409);
    }
  }
  if (sorted.length > 0) {
    await tx.b2bInventoryMovement.createMany({
      data: sorted.map(({ productId, variant, delta }) => ({
        productId, variant, delta, reason: delta < 0 ? 'ORDER' : 'ORDER_RELEASE', actor, orderId,
      })),
    });
  }
  return [...new Set(sorted.filter(({ delta }) => delta > 0).map(({ productId }) => productId))];
}

/** Custom and pre-order lines were never debited and are skipped in both directions. */
export async function changeB2bInventory(
  tx: Prisma.TransactionClient,
  lines: InventoryLine[],
  direction: 'debit' | 'restore',
  actor: string,
  orderId: string,
): Promise<string[]> {
  const sign = direction === 'debit' ? -1 : 1;
  const deltas = lines
    .filter((line) => !line.preorder && !line.custom)
    .map(validLine)
    .map(({ productId, variant, quantity }) => ({ productId, variant, delta: sign * quantity }));
  return applyInventoryDeltas(tx, deltas, actor, orderId);
}

/**
 * Moves an edited order from its previous to its next lines touching only the
 * variants whose stocked quantity changed (pre-order lines count as zero).
 */
export async function reconcileB2bInventory(
  tx: Prisma.TransactionClient,
  previous: InventoryLine[],
  next: InventoryLine[],
  actor: string,
  orderId: string,
): Promise<string[]> {
  const net = new Map<string, InventoryDelta>();
  const add = (lines: InventoryLine[], sign: 1 | -1) => {
    for (const line of lines) {
      if (line.preorder || line.custom) continue;
      const { productId, variant, quantity } = validLine(line);
      const key = `${productId}:${variant}`;
      const entry = net.get(key) ?? { productId, variant, delta: 0 };
      entry.delta += sign * quantity;
      net.set(key, entry);
    }
  };
  add(previous, 1);
  add(next, -1);
  return applyInventoryDeltas(tx, Array.from(net.values()), actor, orderId);
}
