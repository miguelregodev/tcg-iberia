'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Product } from '@/types';
import { ProductGridInfinite } from './ProductGridInfinite';
import { useInfiniteReveal } from '@/hooks/useInfiniteReveal';
import { trackCategoryViewed, trackCollectionViewed, trackProductSearch } from '@/lib/analytics/events';
import { Breadcrumbs } from './Breadcrumbs';
import { CatalogPriceControls } from '@/components/CatalogPriceControls';
import { useCatalogPriceFilter } from '@/hooks/useCatalogPriceFilter';
import { lowestB2bPrice, type B2bVariantProduct } from '@/lib/b2b/variants';
import { CATALOG_LANGUAGES, catalogHref, type CatalogFilters, type CatalogGame } from '@/lib/products/catalog-filters';
import { withUnavailableProductsLast } from '@/lib/products/catalog-order';
import { CatalogDimensionLinks } from './CatalogDimensionLinks';

interface ProductListPageProps {
  title: string;
  /**
   * Substring that must appear in the product's `type` (case-insensitive).
   * Examples: 'booster box', 'pack' (matches 'Booster Pack'),
   * 'bundle' (matches 'Booster Bundle').
   */
  productType: string;
  path: string;
  filters: CatalogFilters;
  gameName?: string;
  products: Product[];
  facets: CatalogGame[];
  prices?: Record<string, B2bVariantProduct>;
  subtitle?: string;
  eyebrow?: string;
  /** Show the language flag badge on each product card. Defaults to true. */
  showLanguageFlag?: boolean;
}

export function ProductListPage({
  title,
  productType,
  path,
  filters,
  gameName,
  products,
  facets,
  prices,
  subtitle,
  eyebrow,
  showLanguageFlag = true,
}: ProductListPageProps) {
  const [inStockOnly, setInStockOnly] = useState(false);
  const { language, tcg, q } = filters;

  useEffect(() => {
    trackCategoryViewed({
      category: productType,
      collection: title,
      language: language ?? 'ALL',
    });
  }, [productType, title, language, tcg]);

  const b2bOverrides = useMemo(() => prices && new Map(Object.entries(prices)), [prices]);
  const availableProducts = useMemo(() => products.filter((p) =>
    b2bOverrides ? lowestB2bPrice(b2bOverrides.get(p.id)) !== null : p.available,
  ), [products, b2bOverrides]);
  const inStockCount = availableProducts.length;
  const stockFilteredProducts = inStockOnly ? availableProducts : products;
  const { visibleProducts: priceFilteredProducts, priceOptions, setPriceOptions, hasPriceFilter, priceKey, priceBounds } =
    useCatalogPriceFilter(stockFilteredProducts, b2bOverrides);
  const visibleProducts = useMemo(
    () => b2bOverrides || inStockOnly ? priceFilteredProducts : withUnavailableProductsLast(priceFilteredProducts),
    [b2bOverrides, inStockOnly, priceFilteredProducts],
  );

  useEffect(() => {
    trackCollectionViewed({
      category: productType,
      collection: title,
      language: language ?? 'ALL',
      results: visibleProducts.length,
    });

    trackProductSearch({
      query: q || productType,
      category: productType,
      language: language ?? 'ALL',
      results: visibleProducts.length,
    });
  }, [productType, title, language, tcg, q, visibleProducts.length]);

  const router = useRouter();
  const hasActiveFilters = hasPriceFilter || !!(language || tcg || q) || inStockOnly;
  const filteredHref = catalogHref(path, filters);
  const resetFilters = () => {
    setPriceOptions((options) => ({ ...options, minPrice: null, maxPrice: null }));
    setInStockOnly(false);
    if (language || tcg || q) router.replace(path, { scroll: false });
  };
  const { visibleCount, sentinelRef, hasMore, saveSnapshot } = useInfiniteReveal({
    total: visibleProducts.length,
    snapshotKey: `${filteredHref}:${inStockOnly}:${priceKey}`,
  });

  return (
    <>
      <Breadcrumbs items={[
        { label: 'Inicio', href: '/' },
        { label: title, href: path },
        ...(gameName ? [{ label: gameName, href: catalogHref(path, { tcg }) }] : []),
        ...(language ? [{ label: CATALOG_LANGUAGES[language], href: catalogHref(path, { tcg, language }) }] : []),
      ]} />

      {/* Hero header */}
      <section className="relative overflow-hidden bg-dark-bgSecondary text-text-primary border-b border-dark-border">
        <div
          className="absolute inset-0 opacity-40 pointer-events-none"
          style={{
            backgroundImage:
              'radial-gradient(circle at 20% 20%, rgba(245,231,122,0.10) 0%, transparent 60%), radial-gradient(circle at 80% 80%, rgba(245,231,122,0.08) 0%, transparent 60%)',
          }}
        />

        <div className="container-custom px-4 relative z-10 py-10 md:py-16">
          <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-6">
            <div>
              <span className="inline-block bg-premium-gold/10 backdrop-blur-sm border border-premium-gold/20 text-premium-gold rounded-full px-3 py-1 text-xs font-semibold uppercase tracking-wider mb-3">
                {eyebrow ?? 'Catálogo'}
              </span>
              <h1 className="font-airstrike text-3xl md:text-5xl lg:text-6xl tracking-wider leading-tight">
                {[title, gameName, language && CATALOG_LANGUAGES[language]].filter(Boolean).join(' · ')}
              </h1>
              <p className="mt-2 text-text-secondary text-base md:text-lg max-w-2xl">
                {subtitle ??
                  'Descubre nuestra colección, filtrada por idioma y siempre con stock real.'}
              </p>
            </div>
          </div>

          <CatalogDimensionLinks path={path} filters={filters} facets={facets} />

          {/* In-stock-only filter — always available, independent of language pills */}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setInStockOnly((v) => !v)}
              aria-pressed={inStockOnly}
              className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-semibold uppercase tracking-wide border transition-colors ${
                inStockOnly
                  ? 'bg-premium-gold text-dark-bg border-premium-gold shadow-sm'
                  : 'bg-dark-surfaceHover text-text-secondary border-dark-border hover:text-text-primary'
              }`}
            >
              {inStockOnly && <span aria-hidden="true">✓</span>}
              Disponible ({inStockCount})
            </button>
          </div>
        </div>
      </section>

      {/* Body */}
      <section className="bg-dark-bg">
        <div className="container-custom px-4 py-10 md:py-14">
          <CatalogPriceControls options={priceOptions} onChange={setPriceOptions} priceBounds={priceBounds} resultCount={visibleProducts.length} />
          {visibleProducts.length === 0 ? (
            <div className="bg-dark-surface rounded-2xl border border-dark-border p-12 text-center shadow-sm">
              <p className="text-4xl sm:text-6xl md:text-8xl font-airstrike text-premium-gold mb-6 tracking-wider">
                {hasActiveFilters ? 'Sin resultados' : 'Próximamente'}
              </p>
              <p className="text-text-secondary mb-8 text-lg">
                {hasActiveFilters
                  ? 'No hay productos que coincidan con los filtros. Restablécelos para ver todos los productos de este catálogo.'
                  : 'Estamos reponiendo stock, vuelve a visitarnos pronto.'}
              </p>
              <div className="flex flex-col sm:flex-row gap-3 justify-center">
                {hasActiveFilters && (
                  <button type="button" onClick={resetFilters} className="btn btn-secondary">
                    Restablecer filtros
                  </button>
                )}
                {language && (
                  <Link
                    href={catalogHref(path, { ...filters, language: undefined })}
                    className="btn btn-secondary"
                  >
                    Ver todos los idiomas
                  </Link>
                )}
                <Link href="/" className="btn btn-primary">
                  Volver al inicio
                </Link>
              </div>
            </div>
          ) : (
            <ProductGridInfinite
              products={visibleProducts}
              visibleCount={visibleCount}
              sentinelRef={sentinelRef}
              hasMore={hasMore}
              showLanguageFlag={showLanguageFlag}
              showAddToCart={path === '/raw'}
              wholesalePrices={b2bOverrides}
              onNavigateAway={saveSnapshot}
            />
          )}
        </div>
      </section>
    </>
  );
}
