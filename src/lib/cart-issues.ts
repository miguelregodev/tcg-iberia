/** A cart line that cannot be ordered as-is (keyed by `cartLineKey`). */
export interface CartLineIssue {
  reason: 'unavailable' | 'no_price' | 'insufficient_stock';
  /** Units that can still be ordered for this line, when known. */
  available?: number;
}

export interface RetailStockInfo {
  canPurchase: boolean;
  stock: number;
}

interface RetailCartLine {
  product: { id: string };
  quantity: number;
}

// Sellado and Apertura en Directo (`_live`) lines share one stock pool.
const baseProductId = (id: string) => id.replace(/_live$/, '');

/**
 * Flags retail cart lines that are no longer purchasable or exceed the live stock.
 * Products missing from `stockById` are not flagged (the check fails open).
 */
export function computeRetailCartIssues<T extends RetailCartLine>(
  items: T[],
  stockById: ReadonlyMap<string, RetailStockInfo>,
  lineKey: (item: T) => string,
): Record<string, CartLineIssue> {
  const issues: Record<string, CartLineIssue> = {};
  // Remaining shared stock per base product, allocated to lines in cart order.
  const remaining = new Map<string, number>();
  for (const item of items) {
    const baseId = baseProductId(item.product.id);
    const info = stockById.get(baseId);
    if (!info) continue;
    if (!info.canPurchase) {
      issues[lineKey(item)] = { reason: 'unavailable' };
      continue;
    }
    const left = remaining.get(baseId) ?? Math.max(0, info.stock);
    if (item.quantity > left) {
      issues[lineKey(item)] = { reason: 'insufficient_stock', available: left };
      remaining.set(baseId, 0);
    } else {
      remaining.set(baseId, left - item.quantity);
    }
  }
  return issues;
}

/** Customer-facing explanation of what to do with a flagged cart line. */
export function describeCartLineIssue(issue: CartLineIssue, { showStock }: { showStock: boolean }): string {
  if (issue.reason === 'no_price') return 'Sin precio mayorista disponible. Elimínalo del carrito para continuar.';
  if (issue.reason === 'unavailable' || issue.available === 0) {
    return 'Agotado o no disponible. Elimínalo del carrito para continuar.';
  }
  if (showStock && issue.available !== undefined) {
    return `Solo ${issue.available === 1 ? 'queda 1 unidad' : `quedan ${issue.available} unidades`}. Reduce la cantidad para continuar.`;
  }
  return 'No hay stock suficiente para esta cantidad. Reduce la cantidad para continuar.';
}
