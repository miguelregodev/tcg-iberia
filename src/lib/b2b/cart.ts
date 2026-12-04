import type { B2bProductVariant, Product } from '@/types';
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
