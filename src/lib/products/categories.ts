/**
 * Canonical mapping of `Product.type` substrings to the public category
 * listing page that showcases that type. Mirrors the `productType` prop
 * each category page passes to `ProductListPage` (case-insensitive
 * "includes" match), so a product's breadcrumb category always points to
 * the same page where that product actually appears.
 */
export interface ProductCategory {
  label: string;
  href: string;
}

export interface CategoryRule extends ProductCategory {
  /** Lowercased substring matched against `Product.type`. */
  match: string;
  /** `false` for categories that are not split by game or language (no TCG/language navigation). */
  gameFilters?: false;
  /** Only list games/languages that currently have stock (empty ones are hidden from filters and menus). */
  facetsInStockOnly?: true;
}

// Ordered most-specific first to avoid broader substrings (e.g. "pack")
// shadowing a more specific category (e.g. "booster box").
export const CATEGORY_RULES: readonly CategoryRule[] = [
  { label: 'Booster Boxes', href: '/booster-boxes', match: 'booster box' },
  { label: 'Elite Trainer Boxes', href: '/etbs', match: 'elite trainer box' },
  { label: 'Booster Bundles', href: '/booster-bundles', match: 'bundle' },
  { label: 'Mystery Packs', href: '/mystery-packs', match: 'mystery', facetsInStockOnly: true },
  { label: 'Booster Packs', href: '/booster-packs', match: 'pack' },
  { label: 'PSA', href: '/psa', match: 'psa' },
  { label: 'Raw', href: '/raw', match: 'raw' },
  { label: 'Accesorios', href: '/accesorios', match: 'accesorios', gameFilters: false },
];

/** Resolves the canonical category (label + href) for a product's `type`, or `null` if none matches. */
export function getCategoryForProductType(type: string | null | undefined): ProductCategory | null {
  if (!type) return null;
  const normalized = type.toLowerCase();
  const rule = CATEGORY_RULES.find((r) => normalized.includes(r.match));
  return rule ? { label: rule.label, href: rule.href } : null;
}

export function getCatalogCategory(slug: string | undefined) {
  return CATEGORY_RULES.find((rule) => rule.href === `/${slug}`);
}

/** Whether products of this type are browsed by game (TCG) and language. */
export function productTypeHasGame(type: string | null | undefined) {
  const normalized = type?.toLowerCase();
  return CATEGORY_RULES.find((rule) => normalized?.includes(rule.match))?.gameFilters !== false;
}
