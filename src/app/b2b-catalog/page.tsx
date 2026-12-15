import { notFound } from 'next/navigation';
import { Navigation } from '@/components/Navigation';
import { Footer } from '@/components/Footer';
import { B2BCatalogPage } from '@/components/B2BCatalogPage';
import { getWholesaleCatalog, hasWholesaleCatalogSession } from '@/lib/b2b/catalog';
import { parseCatalogFilters, type CatalogSearchParams } from '@/lib/products/catalog-filters';

export const metadata = {
  title: 'Catálogo B2B - TCG Iberia',
  description: 'Catálogo mayorista con precios B2B exclusivos',
  robots: { index: false, follow: false },
};

export default async function B2BCatalogRoute({ searchParams }: { searchParams: Promise<CatalogSearchParams> }) {
  const filters = parseCatalogFilters(await searchParams);
  if (!filters) notFound();
  const data = await hasWholesaleCatalogSession() ? await getWholesaleCatalog(filters) : null;

  return (
    <>
      <Navigation catalogSearch={filters} />
      <B2BCatalogPage filters={filters} data={data} />
      <Footer />
    </>
  );
}
