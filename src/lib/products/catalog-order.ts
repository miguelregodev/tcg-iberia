import type { Product } from '@/types';

/** Keep the existing priority or price order within each retail stock group. */
export function withUnavailableProductsLast<T extends Pick<Product, 'available'>>(products: readonly T[]): T[] {
  const available: T[] = [];
  const unavailable: T[] = [];
  for (const product of products) {
    (product.available ? available : unavailable).push(product);
  }
  return available.concat(unavailable);
}
