import { getCategoryForProductType } from '@/lib/products/categories';

/** Customer-submitted B2B orders must include at least this many booster box units (any variant). */
export const B2B_MIN_BOOSTER_BOXES = 10;

export function countB2bBoosterBoxes(lines: Iterable<{ type?: string | null; quantity: number }>): number {
  let count = 0;
  for (const { type, quantity } of lines) {
    if (getCategoryForProductType(type)?.href === '/booster-boxes') count += quantity;
  }
  return count;
}

export function b2bMinimumOrderError(boosterBoxes: number): string | null {
  return boosterBoxes >= B2B_MIN_BOOSTER_BOXES
    ? null
    : `El pedido mínimo B2B es de ${B2B_MIN_BOOSTER_BOXES} booster boxes (llevas ${boosterBoxes}).`;
}
