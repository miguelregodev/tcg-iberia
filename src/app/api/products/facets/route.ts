import { NextRequest, NextResponse } from 'next/server';
import { getActiveB2bCustomer } from '@/lib/b2b/session';
import { wholesaleCatalogInStock, wholesaleCatalogVisibility } from '@/lib/b2b/catalog';
import { getCatalogFacets, publicCatalogInStock, publicCatalogVisibility } from '@/lib/products/catalog';
import { parseCatalogFilters } from '@/lib/products/catalog-filters';
import { captureServerError } from '@/lib/observability/sentry';

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const filters = parseCatalogFilters(Object.fromEntries(params));
  if (!filters?.category) return NextResponse.json({ error: 'Categoría no válida' }, { status: 400 });

  try {
    const wholesale = params.get('b2b') === '1';
    if (wholesale && !await getActiveB2bCustomer(request)) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const facets = wholesale
      ? await getCatalogFacets(wholesaleCatalogVisibility, wholesaleCatalogInStock, filters.category)
      : await getCatalogFacets(publicCatalogVisibility, publicCatalogInStock, filters.category);
    return NextResponse.json(facets, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    captureServerError({ error, module: 'catalog_facets', request });
    return NextResponse.json({ error: 'No se han podido cargar los juegos.' }, { status: 500 });
  }
}
