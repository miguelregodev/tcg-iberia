import { cache } from 'react';
import type { Prisma } from '@prisma/client';
import { db } from '@/lib/db';
import { getCatalogCategory } from './categories';
import { CATALOG_LANGUAGES, isCatalogLanguage, type CatalogFilters, type CatalogGame } from './catalog-filters';
import { tokenize } from './search';

export const publicCatalogVisibility = { visible: true, tcg: { active: true } } satisfies Prisma.ProductWhereInput;
/** Retail products that can be purchased right now (see `getProductInventoryState`). */
export const publicCatalogInStock = { stock: { gt: 0 } } satisfies Prisma.ProductWhereInput;

/** Classification only; callers supply the visibility and stock policy for their channel. */
export function catalogClassification({ category, tcg, language, q }: CatalogFilters): Prisma.ProductWhereInput {
  const rule = getCatalogCategory(category);
  const tokens = q ? tokenize(q) : [];
  return {
    ...(rule && { type: { [rule.exact ? 'equals' : 'contains']: rule.match, mode: 'insensitive' } }),
    ...(tcg && { tcg: { slug: tcg } }),
    ...(language && { language }),
    ...(tokens.length > 0 && {
      AND: tokens.map((token) => ({
        OR: [
          { name: { contains: token, mode: 'insensitive' } },
          { type: { contains: token, mode: 'insensitive' } },
          { description: { contains: token, mode: 'insensitive' } },
        ],
      })),
    }),
  };
}

export function catalogWhere(policy: Prisma.ProductWhereInput, filters: CatalogFilters): Prisma.ProductWhereInput {
  return { AND: [policy, catalogClassification(filters)] };
}

export const getActiveGames = cache(() => db.tcg.findMany({
  where: { active: true },
  select: { id: true, slug: true, name: true },
  orderBy: { name: 'asc' },
}));

/**
 * Games (and their languages) that have products in `category` under the channel's visibility `policy`.
 * Categories flagged `facetsInStockOnly` also require the channel's `inStock` condition.
 */
export async function getCatalogFacets(
  policy: Prisma.ProductWhereInput,
  inStock: Prisma.ProductWhereInput,
  category?: string,
): Promise<CatalogGame[]> {
  const rule = getCatalogCategory(category);
  if (rule?.gameFilters === false) return [];
  const [pairs, games] = await Promise.all([
    db.product.groupBy({
      by: ['tcgId', 'language'],
      where: catalogWhere(rule?.facetsInStockOnly ? { AND: [policy, inStock] } : policy, { category }),
    }),
    getActiveGames(),
  ]);
  const languagesByGame = new Map<string, CatalogGame['languages']>();
  for (const { tcgId, language } of pairs) {
    const languages = languagesByGame.get(tcgId) ?? [];
    if (isCatalogLanguage(language)) languages.push(language);
    languagesByGame.set(tcgId, languages);
  }
  return games.flatMap(({ id, slug, name }) => {
    const languages = languagesByGame.get(id);
    return languages ? [{ slug, name, languages: LANGUAGE_ORDER.filter((language) => languages.includes(language)) }] : [];
  });
}

const LANGUAGE_ORDER = Object.keys(CATALOG_LANGUAGES).filter(isCatalogLanguage);
