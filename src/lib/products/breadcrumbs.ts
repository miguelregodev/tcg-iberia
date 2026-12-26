import type { Product } from '@/types';
import { getCategoryForProductType, productTypeHasGame } from './categories';
import { CATALOG_LANGUAGES, catalogHref } from './catalog-filters';

export function productCatalogBreadcrumbs(product: Product, wholesale = false) {
  const category = getCategoryForProductType(product.type);
  const path = wholesale ? '/b2b-catalog' : category?.href ?? '/search';
  const scope = wholesale ? { category: category?.href.slice(1) } : {};
  const tcg = product.tcg?.slug;
  return [
    { label: 'Inicio', href: '/' },
    ...(wholesale ? [{ label: 'Catálogo B2B', href: path }] : []),
    ...(category ? [{ label: category.label, href: catalogHref(path, scope) }] : []),
    ...(product.tcg && productTypeHasGame(product.type) ? [
      { label: product.tcg.name, href: catalogHref(path, { ...scope, tcg }) },
      ...(product.language !== 'NONE' ? [
        { label: CATALOG_LANGUAGES[product.language], href: catalogHref(path, { ...scope, tcg, language: product.language }) },
      ] : []),
    ] : []),
    { label: product.name },
  ];
}
