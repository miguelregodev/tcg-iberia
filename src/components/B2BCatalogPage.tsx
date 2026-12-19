'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useInfiniteReveal } from '@/hooks/useInfiniteReveal';
import { useB2BSession } from '@/context/B2BSessionContext';
import { trackCategoryViewed } from '@/lib/analytics/events';
import type { getWholesaleCatalog } from '@/lib/b2b/catalog';
import { lowestB2bPrice } from '@/lib/b2b/variants';
import { CATALOG_LANGUAGES, catalogHref, type CatalogFilters } from '@/lib/products/catalog-filters';
import { getCatalogCategory } from '@/lib/products/categories';
import { useCatalogPriceFilter } from '@/hooks/useCatalogPriceFilter';
import { B2BModal } from './B2BModal';
import { Breadcrumbs } from './Breadcrumbs';
import { CatalogDimensionLinks } from './CatalogDimensionLinks';
import { CatalogPriceControls } from './CatalogPriceControls';
import { ProductGridInfinite } from './ProductGridInfinite';

const PATH = '/b2b-catalog';
const EMPTY_PRODUCTS: NonNullable<Props['data']>['products'] = [];

interface Props {
  filters: CatalogFilters;
  data: Awaited<ReturnType<typeof getWholesaleCatalog>> | null;
}

export function B2BCatalogPage({ filters, data }: Props) {
  const router = useRouter();
  const { isB2B, customer, loading } = useB2BSession();
  const [loginDismissed, setLoginDismissed] = useState(false);
  const [inStockOnly, setInStockOnly] = useState(false);
  const { language, tcg, category } = filters;
  const languageLabel = language && CATALOG_LANGUAGES[language];
  const filteredHref = catalogHref(PATH, filters);

  useEffect(() => {
    if (!loading && !isB2B && loginDismissed) router.replace('/');
  }, [loading, isB2B, loginDismissed, router]);

  useEffect(() => {
    if (data) trackCategoryViewed({ category: 'b2b-catalog', collection: 'Catálogo B2B', language: language ?? 'ALL' });
  }, [data, language]);

  const prices = useMemo(() => new Map(Object.entries(data?.prices ?? {})), [data]);
  const products = data?.products ?? EMPTY_PRODUCTS;
  const availableProducts = useMemo(() => products.filter((p) => lowestB2bPrice(prices.get(p.id)) !== null), [products, prices]);
  const { visibleProducts, priceOptions, setPriceOptions, hasPriceFilter, priceKey, priceBounds } =
    useCatalogPriceFilter(inStockOnly ? availableProducts : products, prices);
  const { visibleCount, sentinelRef, hasMore, saveSnapshot } = useInfiniteReveal({
    total: visibleProducts.length,
    snapshotKey: `${filteredHref}:${inStockOnly}:${priceKey}`,
  });

  if (loading || (isB2B && !data)) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-dark-bg">
        <span className="h-8 w-8 rounded-full border-2 border-premium-gold border-t-transparent animate-spin" role="status" aria-label="Cargando catálogo" />
      </div>
    );
  }

  if (!isB2B || !data) {
    return (
      <div className="min-h-screen bg-dark-bg">
        <B2BModal isOpen={!loginDismissed} onClose={() => setLoginDismissed(true)}
          redirectTo={filteredHref} loginAfterCustomerSignOut />
      </div>
    );
  }

  const categoryLabel = getCatalogCategory(category)?.label;
  const gameName = data.facets.find(({ slug }) => slug === tcg)?.name ?? products[0]?.tcg?.name;
  return (
    <>
      <Breadcrumbs items={[
        { label: 'Inicio', href: '/' },
        { label: 'Catálogo B2B', href: PATH },
        ...(categoryLabel ? [{ label: categoryLabel, href: catalogHref(PATH, { category }) }] : []),
        ...(gameName ? [{ label: gameName, href: catalogHref(PATH, { category, tcg }) }] : []),
        ...(languageLabel ? [{ label: languageLabel, href: catalogHref(PATH, { category, tcg, language }) }] : []),
      ]} />
      <section className="relative overflow-hidden bg-dark-bgSecondary text-text-primary border-b border-dark-border">
        <div className="absolute inset-0 opacity-40 pointer-events-none"
          style={{ backgroundImage: 'radial-gradient(circle at 20% 20%, rgba(245,231,122,0.10) 0%, transparent 60%), radial-gradient(circle at 80% 80%, rgba(245,231,122,0.08) 0%, transparent 60%)' }} />
        <div className="container-custom px-4 relative z-10 py-10 md:py-16">
          <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-6">
            <div>
              <span className="inline-block bg-premium-gold/15 border border-premium-gold/30 text-premium-gold rounded-full px-3 py-1 text-xs font-semibold uppercase tracking-wider mb-3">
                Portal Mayorista
              </span>
              <h1 className="font-airstrike text-3xl md:text-5xl lg:text-6xl tracking-wider leading-tight">catalogo b2b</h1>
              <p className="mt-2 text-text-secondary text-base md:text-lg max-w-2xl">
                Bienvenido{customer?.contactName ? `, ${customer.contactName}` : ''}. Aquí encontrarás todos los productos con tarifas mayoristas activas.
              </p>
            </div>
            <span className="self-start md:self-auto shrink-0 inline-flex items-center gap-2 bg-premium-gold/15 border border-premium-gold/30 text-premium-gold rounded-xl px-4 py-2 text-sm font-semibold">
              🏢 {customer?.companyName ?? 'Cliente B2B'}
            </span>
          </div>
          <CatalogDimensionLinks path={PATH} filters={filters} facets={data.facets} showCategories />
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => setInStockOnly((value) => !value)} aria-pressed={inStockOnly}
              className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-semibold uppercase tracking-wide border transition-colors ${
                inStockOnly ? 'bg-premium-gold text-dark-bg border-premium-gold shadow-sm'
                  : 'bg-dark-surfaceHover text-text-secondary border-dark-border hover:text-text-primary'
              }`}>
              {inStockOnly && <span aria-hidden="true">✓</span>} Disponible ({availableProducts.length})
            </button>
          </div>
        </div>
      </section>
      <section className="bg-dark-bg">
        <div className="container-custom px-4 py-10 md:py-14">
          <CatalogPriceControls options={priceOptions} onChange={setPriceOptions} priceBounds={priceBounds} resultCount={visibleProducts.length} />
          {visibleProducts.length === 0 && hasPriceFilter ? (
            <p className="py-12 text-center text-text-secondary">No hay productos en este rango de precios. Ajusta los límites o quita el filtro de precio.</p>
          ) : visibleProducts.length === 0 ? (
            <div className="bg-dark-surface rounded-2xl border border-dark-border p-12 text-center shadow-sm">
              <div className="text-5xl mb-4">📦</div>
              <p className="text-xl font-semibold text-text-primary mb-2">No hay productos disponibles</p>
              <p className="text-text-secondary mb-6">
                No hay productos con tarifas mayoristas{languageLabel ? ` en ${languageLabel}` : ''} todavía.
                Contacta con <a href="mailto:sales@tcgiberia.com" className="text-premium-gold font-medium hover:underline">sales@tcgiberia.com</a> para más información.
              </p>
              {language && <Link href={catalogHref(PATH, { ...filters, language: undefined })} className="btn btn-secondary">Ver todos los idiomas</Link>}
            </div>
          ) : (
            <>
              <p className="text-sm text-text-secondary mb-6">
                {visibleProducts.length} producto{visibleProducts.length !== 1 ? 's' : ''} con tarifa mayorista
                {languageLabel ? ` en ${languageLabel}` : ''}
              </p>
              <ProductGridInfinite products={visibleProducts} visibleCount={visibleCount} sentinelRef={sentinelRef}
                hasMore={hasMore} onNavigateAway={saveSnapshot} wholesalePrices={prices} />
            </>
          )}
        </div>
      </section>
    </>
  );
}
