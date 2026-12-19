import { Navigation } from '@/components/Navigation';
import { Footer } from '@/components/Footer';
import { SearchResultsPage } from '@/components/SearchResultsPage';
import { notFound } from 'next/navigation';
import { parseCatalogFilters, type CatalogSearchParams } from '@/lib/products/catalog-filters';

interface PageProps {
  searchParams: Promise<CatalogSearchParams>;
}

export const metadata = {
  title: 'Búsqueda - TCG Iberia',
  description: 'Encuentra booster boxes, sobres, ETBs y bundles en el catálogo de TCG Iberia.',
  robots: { index: false, follow: true },
};

export default async function SearchPage({ searchParams }: PageProps) {
  const filters = parseCatalogFilters(await searchParams);
  if (!filters) notFound();

  return (
    <>
      <Navigation catalogSearch={filters} />
      <SearchResultsPage query={filters.q ?? ''} filters={filters} />
      <Footer />
    </>
  );
}
