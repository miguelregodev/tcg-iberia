/**
 * Canonical mapping of `Product.type` to public category listings.
 * Used by both the catalog query and a product's breadcrumb.
 */
export const THREE_D_PRODUCT_TYPE = '3D';

export interface ProductCategory {
  label: string;
  href: string;
}

export interface CategoryRule extends ProductCategory {
  /** Lowercased value matched against `Product.type`. */
  match: string;
  /** Match the whole type instead of a substring. */
  exact?: true;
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
  { label: THREE_D_PRODUCT_TYPE, href: '/3d', match: THREE_D_PRODUCT_TYPE.toLowerCase(), exact: true, gameFilters: false },
];

function findProductTypeRule(type: string | null | undefined) {
  const normalized = type?.toLowerCase();
  if (!normalized) return undefined;
  return CATEGORY_RULES.find(({ match, exact }) => exact ? normalized === match : normalized.includes(match));
}

/** Resolves the canonical category (label + href) for a product's `type`, or `null` if none matches. */
export function getCategoryForProductType(type: string | null | undefined): ProductCategory | null {
  const rule = findProductTypeRule(type);
  return rule ? { label: rule.label, href: rule.href } : null;
}

export function is3DProductType(type: unknown): boolean {
  return typeof type === 'string' && type.toLowerCase() === THREE_D_PRODUCT_TYPE.toLowerCase();
}

export function getCatalogCategory(slug: string | undefined) {
  return CATEGORY_RULES.find((rule) => rule.href === `/${slug}`);
}

/** Whether products of this type are browsed by game (TCG) and language. */
export function productTypeHasGame(type: string | null | undefined) {
  return findProductTypeRule(type)?.gameFilters !== false;
}
