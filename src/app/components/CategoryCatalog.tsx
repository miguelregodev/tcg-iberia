import { cache } from 'react';
import type { Metadata } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';
import { Navigation } from '@/components/Navigation';
import { Footer } from '@/components/Footer';
import { ProductListPage } from '@/components/ProductListPage';
import { db } from '@/lib/db';
import { getWholesaleCatalog, hasWholesaleCatalogSession } from '@/lib/b2b/catalog';
import { getCatalogCategory } from '@/lib/products/categories';
import { CATALOG_LANGUAGES, catalogHref, parseCatalogFilters, parseCatalogSegments, type CatalogSearchParams } from '@/lib/products/catalog-filters';
import { catalogWhere, getActiveGames, getCatalogFacets, publicCatalogInStock, publicCatalogVisibility } from '@/lib/products/catalog';
import { publicProductSelect, serializePublicProduct } from '@/lib/products/serialization';

interface PageProps {
  params?: Promise<{ facets?: string[] }>;
  searchParams: Promise<CatalogSearchParams>;
}

const getPublicFacets = cache((category: string) => getCatalogFacets(publicCatalogVisibility, publicCatalogInStock, category));

/**
 * Resolves filters from `/{category}/{tcg}/{language}` segments plus query
 * params. `redirectTo` is set when the request is a non-canonical spelling of
 * a TCG URL (e.g. `?tcg=pokemon`), so it can be permanently redirected.
 */
async function resolveCategoryRequest(category: string, { params, searchParams }: PageProps) {
  const rule = getCatalogCategory(category);
  const segments = (await params)?.facets;
  const query = await searchParams;
  const fromPath = parseCatalogSegments(segments);
  if (!rule || !fromPath) notFound();
  const inPath = segments !== undefined && segments.length > 0;
  const filters = parseCatalogFilters({
    ...query,
    ...(inPath && { tcg: fromPath.tcg, language: fromPath.language }),
    category,
  });
  if (!filters) notFound();
  const nonCanonical = inPath
    ? fromPath.tcg !== filters.tcg || query.tcg !== undefined || query.language !== undefined
    : query.tcg !== undefined || (rule.gameFilters === false && query.language !== undefined);
  const redirectTo = nonCanonical ? catalogHref(rule.href, { tcg: filters.tcg, language: filters.language, q: filters.q }) : undefined;
  return { rule, filters, redirectTo };
}

export function categoryMetadata(category: string) {
  return async (props: PageProps): Promise<Metadata> => {
    const { rule, filters } = await resolveCategoryRequest(category, props);
    const game = filters.tcg ? (await getActiveGames()).find(({ slug }) => slug === filters.tcg) : undefined;
    if (filters.tcg && !game) notFound();
    const language = filters.language ? CATALOG_LANGUAGES[filters.language] : undefined;
    const heading = [rule.label, game?.name, language].filter(Boolean).join(' · ');
    const canonical = catalogHref(rule.href, { tcg: game?.slug, language: filters.language });
    const facets = game || language ? await getPublicFacets(category) : [];
    const available = facets.some((entry) => (!game || entry.slug === game.slug) &&
      (!filters.language || entry.languages.includes(filters.language)));
    const title = `${heading} | TCG Iberia`;
    const description = `Explora el catálogo de ${heading} en TCG Iberia.`;
    return {
      title,
      description,
      alternates: { canonical },
      openGraph: { title, description, url: canonical },
      robots: filters.q || ((game || language) && !available) ? { index: false, follow: true } : undefined,
    };
  };
}

export function categoryPage(category: string, presentation: { eyebrow: string; subtitle: string; showLanguageFlag?: boolean }) {
  return async function CategoryPage(props: PageProps) {
    const { rule, filters, redirectTo } = await resolveCategoryRequest(category, props);
    if (redirectTo) permanentRedirect(redirectTo);
    const [game, wholesale] = await Promise.all([
      filters.tcg ? getActiveGames().then((games) => games.find(({ slug }) => slug === filters.tcg)) : undefined,
      hasWholesaleCatalogSession(),
    ]);
    if (filters.tcg && !game) notFound();

    const data = wholesale
      ? await getWholesaleCatalog(filters)
      : await Promise.all([
          db.product.findMany({
            where: catalogWhere(publicCatalogVisibility, filters),
            select: publicProductSelect,
            orderBy: [{ priority: 'asc' }, { id: 'asc' }],
          }),
          getPublicFacets(category),
        ]).then(([products, facets]) => ({ products: products.map(serializePublicProduct), facets, prices: undefined }));

    return (
      <>
        <Navigation catalogSearch={filters} />
        <ProductListPage title={rule.label} path={rule.href} productType={rule.match}
          filters={{ ...filters, category: undefined }} gameName={game?.name}
          products={data.products} facets={data.facets} prices={data.prices} {...presentation} />
        <Footer />
      </>
    );
  };
}
