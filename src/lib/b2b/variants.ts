import type { B2bProductVariant } from '@/types';

export const B2B_VARIANTS = ['SEALED', 'NO_SHRINK'] as const;
export const B2B_VARIANT_LABEL: Record<B2bProductVariant, string> = {
  SEALED: 'Sellado',
  NO_SHRINK: 'No Shrink',
};

export interface B2bVariantProduct {
  b2bPrice: number | null;
  b2bPriceNoShrink: number | null;
  stock: number;
  noShrinkStock: number;
}

export function isB2bVariant(value: unknown): value is B2bProductVariant {
  return value === 'SEALED' || value === 'NO_SHRINK';
}

export function b2bLineKey(productId: string, variant: B2bProductVariant = 'SEALED'): string {
  return `${productId}:${variant}`;
}

export function getB2bVariant(product: B2bVariantProduct, variant: B2bProductVariant) {
  const price = variant === 'NO_SHRINK' ? product.b2bPriceNoShrink : product.b2bPrice;
  const stock = variant === 'NO_SHRINK' ? product.noShrinkStock : product.stock;
  return {
    variant,
    price,
    stock,
    available: price !== null && Number.isFinite(price) && price > 0 && stock > 0,
  };
}

export function configuredB2bVariants(product: B2bVariantProduct | undefined) {
  return product
    ? B2B_VARIANTS.map((variant) => getB2bVariant(product, variant)).filter((v) => v.price !== null && Number.isFinite(v.price) && v.price > 0)
    : [];
}

export function availableB2bVariants(product: B2bVariantProduct | undefined) {
  return configuredB2bVariants(product).filter((v) => v.available);
}

export function defaultB2bVariant(product: B2bVariantProduct | undefined): B2bProductVariant | null {
  const variants = availableB2bVariants(product);
  return variants.find((v) => v.variant === 'NO_SHRINK')?.variant ?? variants[0]?.variant ?? null;
}

// Shown regardless of stock: the price is the configured B2B price, not a purchasability check.
export function lowestB2bPrice(product: B2bVariantProduct | undefined): number | null {
  const prices = configuredB2bVariants(product).map((v) => v.price!);
  return prices.length ? Math.min(...prices) : null;
}

export function b2bLineDescription(item: { name: string; variant?: B2bProductVariant | null; custom?: boolean }): string {
  if (item.custom) return item.name;
  return `${item.name} - ${B2B_VARIANT_LABEL[item.variant ?? 'SEALED']}`;
}
