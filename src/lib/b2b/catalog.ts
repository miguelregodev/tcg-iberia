import { cache } from 'react';
import type { Prisma } from '@prisma/client';
import { db } from '@/lib/db';
import { b2bNetPrice } from './company';
import { getB2bSessionFromCookies } from './session';
import { catalogWhere, getCatalogFacets } from '@/lib/products/catalog';
import type { CatalogFilters } from '@/lib/products/catalog-filters';
import { publicProductSelect, serializePublicProduct } from '@/lib/products/serialization';

export const wholesaleCatalogVisibility = {
  visible: true,
  tcg: { active: true },
  OR: [{ b2bPrice: { gt: 0 } }, { b2bPriceNoShrink: { gt: 0 } }],
} satisfies Prisma.ProductWhereInput;

/** A wholesale variant (sealed or No Shrink) that is both priced and in stock. */
export const wholesaleCatalogInStock = {
  OR: [
    { b2bPrice: { gt: 0 }, stock: { gt: 0 } },
    { b2bPriceNoShrink: { gt: 0 }, noShrinkStock: { gt: 0 } },
  ],
} satisfies Prisma.ProductWhereInput;

export const hasWholesaleCatalogSession = cache(async () =>
  (await getB2bSessionFromCookies())?.customer.status === 'ACTIVE',
);

// Only call after verifying an active B2B session.
export async function getWholesaleCatalog(filters: CatalogFilters) {
  const [rows, facets] = await Promise.all([
    db.product.findMany({
      where: catalogWhere(wholesaleCatalogVisibility, filters),
      orderBy: [{ priority: 'asc' }, { id: 'asc' }],
      select: { ...publicProductSelect, b2bPrice: true, b2bPriceNoShrink: true, noShrinkStock: true },
    }),
    getCatalogFacets(wholesaleCatalogVisibility, wholesaleCatalogInStock, filters.category),
  ]);
  const prices = Object.fromEntries(rows.map((product) => [product.id, {
    stock: product.stock,
    noShrinkStock: product.noShrinkStock,
    b2bPrice: product.b2bPrice ? b2bNetPrice(Number(product.b2bPrice)) : null,
    b2bPriceNoShrink: product.b2bPriceNoShrink ? b2bNetPrice(Number(product.b2bPriceNoShrink)) : null,
  }]));
  return { products: rows.map(serializePublicProduct), prices, facets };
}
