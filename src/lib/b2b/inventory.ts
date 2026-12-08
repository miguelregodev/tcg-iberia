import type { Prisma } from '@prisma/client';
import type { B2bProductVariant } from '@/types';
import { B2bServiceError } from './errors';
import { isB2bVariant } from './variants';

interface InventoryLine {
  productId: string;
  variant?: B2bProductVariant | null;
  quantity: number;
  preorder?: boolean;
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
 * Conditional updates re-check stock after acquiring PostgreSQL's row lock.
 * Pre-order lines are skipped in both directions: they were never debited.
 */
export async function changeB2bInventory(
  tx: Prisma.TransactionClient,
  lines: InventoryLine[],
  direction: 'debit' | 'restore',
  actor: string,
  orderId: string,
): Promise<void> {
  // Consistent product ordering prevents deadlocks for overlapping multi-line orders.
  const sorted = lines.filter((line) => !line.preorder).sort((a, b) => a.productId.localeCompare(b.productId));
  for (const line of sorted) {
    if (!Number.isInteger(line.quantity) || line.quantity <= 0) {
      throw new B2bServiceError('Cantidad de inventario inválida.', 422);
    }
    const variant = line.variant ?? 'SEALED';
    if (!isB2bVariant(variant)) throw new B2bServiceError('Variante inválida.', 422);
    const field = variant === 'NO_SHRINK' ? 'noShrinkStock' : 'stock';
    const result = await tx.product.updateMany({
      where: {
        id: line.productId,
        ...(direction === 'debit' ? { visible: true, [field]: { gte: line.quantity } } : {}),
      },
      data: { [field]: direction === 'debit' ? { decrement: line.quantity } : { increment: line.quantity } },
    });
    if (result.count !== 1) {
      throw new B2bServiceError('Stock insuficiente o producto no disponible. Actualiza el carrito.', 409);
    }
    await tx.b2bInventoryMovement.create({
      data: {
        productId: line.productId,
        variant,
        delta: direction === 'debit' ? -line.quantity : line.quantity,
        reason: direction === 'debit' ? 'ORDER' : 'ORDER_RELEASE',
        actor,
        orderId,
      },
    });
  }
}
