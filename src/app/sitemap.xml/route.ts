import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { CATEGORY_RULES } from '@/lib/products/categories';
import { catalogHref } from '@/lib/products/catalog-filters';
import { getActiveGames, publicCatalogVisibility } from '@/lib/products/catalog';

export const dynamic = 'force-dynamic';

export async function GET() {
  const origin = process.env.NEXT_PUBLIC_APP_URL?.trim() || 'https://tcgiberia.com';
  const [inventory, products, games] = await Promise.all([
    db.product.groupBy({ by: ['type', 'tcgId', 'language'], where: publicCatalogVisibility, _max: { stock: true } }),
    db.product.findMany({
      where: publicCatalogVisibility,
      select: { slug: true, updatedAt: true },
    }),
    getActiveGames(),
  ]);
  const slugs = new Map(games.map(({ id, slug }) => [id, slug]));
  const paths = new Set(['/', '/releases-calendar']);
  for (const { href, match, gameFilters, facetsInStockOnly } of CATEGORY_RULES) {
    paths.add(href);
    if (gameFilters === false) continue;
    for (const { type, tcgId, language, _max } of inventory) {
      const tcg = slugs.get(tcgId);
      if (!tcg || !type?.toLowerCase().includes(match)) continue;
      if (facetsInStockOnly && !((_max.stock ?? 0) > 0)) continue;
      paths.add(catalogHref(href, { tcg }));
      if (language !== 'NONE') {
        paths.add(catalogHref(href, { language }));
        paths.add(catalogHref(href, { tcg, language }));
      }
    }
  }
  const entries = [
    ...Array.from(paths, (path) => ({ url: new URL(path, origin).href, lastModified: null })),
    ...products.map(({ slug, updatedAt }) => ({
      url: new URL(`/product/${encodeURIComponent(slug)}`, origin).href,
      lastModified: updatedAt,
    })),
  ].map(({ url, lastModified }) =>
    `<url><loc>${url.replace(/&/g, '&amp;')}</loc>${lastModified ? `<lastmod>${lastModified.toISOString()}</lastmod>` : ''}</url>`,
  );
  return new NextResponse(
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${entries.join('\n')}</urlset>`,
    { headers: { 'Content-Type': 'application/xml; charset=utf-8' } },
  );
}
