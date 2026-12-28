import { NextResponse, NextRequest } from 'next/server';
import { db } from '@/lib/db';
import { captureServerError } from '@/lib/observability/sentry';
import { publicProductSelect, serializePublicProduct } from '@/lib/products/serialization';
import { catalogWhere, publicCatalogVisibility } from '@/lib/products/catalog';
import { parseCatalogFilters } from '@/lib/products/catalog-filters';
import { withUnavailableProductsLast } from '@/lib/products/catalog-order';

export async function GET(request: NextRequest) {
  try {
    const searchParams = request.nextUrl.searchParams;
    const type = searchParams.get('type');
    const filters = parseCatalogFilters(Object.fromEntries(searchParams));
    if (!filters) return NextResponse.json({ error: 'Filtros de catálogo no válidos' }, { status: 400 });

    const products = await db.product.findMany({
      where: catalogWhere({
        ...publicCatalogVisibility,
        ...(type && { type: { equals: type, mode: 'insensitive' } }),
      }, filters),
      orderBy: [{ priority: 'asc' }, { id: 'asc' }],
      select: publicProductSelect,
    });

    const publicProducts = products.map(serializePublicProduct);

    return NextResponse.json(withUnavailableProductsLast(publicProducts));
  } catch (error) {
    console.error('GET /api/products error', error);
    captureServerError({
      error,
      module: 'products_api',
      request,
    });
    return NextResponse.json({ error: 'Failed to fetch products' }, { status: 500 });
  }
}
