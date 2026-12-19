import type { B2bProductVariant, Product } from '@/types';
import type { CartLineIssue } from '@/lib/cart-issues';
import { b2bLineKey } from './variants';

export interface B2bCartLine {
  product: Product;
  quantity: number;
  variant?: B2bProductVariant;
}

export function cartLineKey(line: B2bCartLine): string {
  return b2bLineKey(line.product.id, line.variant ?? 'SEALED');
}

export function mergeB2bCartLine(lines: B2bCartLine[], product: Product, quantity: number, variant: B2bProductVariant): B2bCartLine[] {
  const key = b2bLineKey(product.id, variant);
  const existing = lines.find((line) => cartLineKey(line) === key);
  return existing
    ? lines.map((line) => cartLineKey(line) === key ? { ...line, quantity: line.quantity + quantity, variant } : line)
    : [...lines, { product, quantity, variant }];
}

export interface B2bCartRejection {
  productId: string;
  variant?: B2bProductVariant;
  reason: CartLineIssue['reason'];
  available?: number;
}

const REJECTION_SUMMARY_LABEL: Record<CartLineIssue['reason'], string> = {
  unavailable: 'Agotados o no disponibles',
  no_price: 'Sin precio mayorista',
  insufficient_stock: 'Sin stock suficiente',
};

/** Cart-level error naming every rejected product, grouped by reason (e.g. missing price vs. stock). */
export function summarizeB2bCartRejections(
  rejections: B2bCartRejection[],
  nameFor: (rejection: B2bCartRejection) => string,
): string {
  const groups = new Map<CartLineIssue['reason'], Set<string>>();
  for (const rejection of rejections) {
    const reason = rejection.reason === 'insufficient_stock' && rejection.available === 0 ? 'unavailable' : rejection.reason;
    if (!groups.has(reason)) groups.set(reason, new Set());
    groups.get(reason)!.add(nameFor(rejection));
  }
  const parts = (Object.keys(REJECTION_SUMMARY_LABEL) as CartLineIssue['reason'][])
    .filter((reason) => groups.has(reason))
    .map((reason) => `${REJECTION_SUMMARY_LABEL[reason]}: ${Array.from(groups.get(reason)!).join(', ')}`);
  return `${parts.join('. ')}. Elimina o reduce los productos marcados para continuar.`;
}

/**
 * Applies a server-validated draft while keeping rejected lines visible so the customer can fix them.
 * A rejected new line is dropped and a rejected quantity increase is reverted; reductions and removals
 * always stick so the customer can work their way back to a valid cart. `blocked` is true when the
 * change the customer just made (new line or larger quantity) is itself rejected.
 */
export function reconcileB2bCartDraft<T extends B2bCartLine, V extends { productId: string; variant?: B2bProductVariant | null }>(
  current: T[],
  draft: T[],
  validItems: V[],
  rejections: B2bCartRejection[],
  applyValid: (line: T, item: V) => T,
): { lines: T[]; issues: Record<string, CartLineIssue>; blocked: boolean } {
  const valid = new Map(validItems.map((item) => [b2bLineKey(item.productId, item.variant ?? 'SEALED'), item]));
  const rejected = new Map(rejections.map((r) => [b2bLineKey(r.productId, r.variant ?? 'SEALED'), r]));
  const lines: T[] = [];
  const issues: Record<string, CartLineIssue> = {};
  let blocked = false;
  for (const line of draft) {
    const key = cartLineKey(line);
    const item = valid.get(key);
    if (item) {
      lines.push(applyValid(line, item));
      continue;
    }
    const rejection = rejected.get(key);
    if (!rejection) continue;
    const previous = current.find((c) => cartLineKey(c) === key);
    if (!previous || line.quantity > previous.quantity) blocked = true;
    if (!previous) continue;
    lines.push(line.quantity > previous.quantity ? previous : line);
    issues[key] = { reason: rejection.reason, ...(rejection.available !== undefined && { available: rejection.available }) };
  }
  return { lines, issues, blocked };
}
