import type { Language } from '@prisma/client';
import { getCatalogCategory } from './categories';

export type CatalogLanguage = Exclude<Language, 'NONE'>;

export const CATALOG_LANGUAGES: Record<CatalogLanguage, string> = {
  ENGLISH: 'Inglés',
  JAPANESE: 'Japonés',
  KOREAN: 'Coreano',
  SPANISH: 'Español',
  CHINESE: 'Chino',
};

export const CATALOG_LANGUAGE_FLAGS: Record<CatalogLanguage, string> = {
  ENGLISH: '/images/united-kingdom.png',
  JAPANESE: '/images/japan.png',
  KOREAN: '/images/south-korea.png',
  SPANISH: '/images/spain.png',
  CHINESE: '/images/china.png',
};

export interface CatalogFilters {
  category?: string;
  tcg?: string;
  language?: CatalogLanguage;
  q?: string;
}

export interface CatalogGame {
  slug: string;
  name: string;
  languages: CatalogLanguage[];
}

export const TCG_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export type CatalogSearchParams = Record<string, string | string[] | undefined>;

export function canonicalTcgSlug(slug: string): string {
  return slug === 'yugi-oh' ? 'yu-gi-oh' : slug;
}

export function isCatalogLanguage(language: unknown): language is CatalogLanguage {
  return typeof language === 'string' && Object.prototype.hasOwnProperty.call(CATALOG_LANGUAGES, language);
}

export function parseCatalogFilters(params: CatalogSearchParams): CatalogFilters | null {
  const { category, tcg, language, q } = params;
  if (
    (category !== undefined && (typeof category !== 'string' || !getCatalogCategory(category))) ||
    (tcg !== undefined && (typeof tcg !== 'string' || tcg.length > 100 || !TCG_SLUG_PATTERN.test(tcg))) ||
    (language !== undefined && !isCatalogLanguage(language)) ||
    (q !== undefined && typeof q !== 'string')
  ) return null;

  if (category !== undefined && getCatalogCategory(category)?.gameFilters === false) {
    return { category, q: q?.trim().slice(0, 100) };
  }
  return {
    category,
    tcg: tcg === undefined ? undefined : canonicalTcgSlug(tcg),
    language,
    q: q?.trim().slice(0, 100),
  };
}

/** URL path segment for each language, e.g. `/booster-boxes/pokemon/japanese`. */
export const CATALOG_LANGUAGE_SLUGS: Record<CatalogLanguage, string> = {
  ENGLISH: 'english',
  JAPANESE: 'japanese',
  KOREAN: 'korean',
  SPANISH: 'spanish',
  CHINESE: 'chinese',
};

export function languageFromSlug(slug: string): CatalogLanguage | undefined {
  return Object.keys(CATALOG_LANGUAGE_SLUGS).filter(isCatalogLanguage).find((language) => CATALOG_LANGUAGE_SLUGS[language] === slug);
}

/**
 * Parses `/{category}/{tcg}[/{language}]` path segments. Returns null for
 * malformed segments so the page can 404 instead of rendering a duplicate URL.
 */
export function parseCatalogSegments(segments: string[] | undefined): Pick<CatalogFilters, 'tcg' | 'language'> | null {
  if (!segments || segments.length === 0) return {};
  const [tcg, languageSlug, ...rest] = segments;
  if (rest.length > 0 || tcg.length > 100 || !TCG_SLUG_PATTERN.test(tcg)) return null;
  if (languageSlug === undefined) return { tcg };
  const language = languageFromSlug(languageSlug);
  return language ? { tcg, language } : null;
}

/**
 * Builds a catalogue URL. Public category pages use SEO path segments for
 * TCG and language (`/booster-boxes/one-piece/japanese`); everything else
 * (search, B2B catalogue, language-only legacy URLs) uses query parameters.
 */
export function catalogHref(path: string, filters: CatalogFilters = {}) {
  const usePathSegments = !!filters.tcg && !filters.category && !!getCatalogCategory(path.slice(1));
  const params = new URLSearchParams();
  for (const key of ['category', 'tcg', 'language', 'q'] as const) {
    const value = filters[key];
    if (value && !(usePathSegments && (key === 'tcg' || key === 'language'))) params.set(key, value);
  }
  const base = usePathSegments
    ? `${path}/${filters.tcg}${filters.language ? `/${CATALOG_LANGUAGE_SLUGS[filters.language]}` : ''}`
    : path;
  const query = params.toString();
  return query ? `${base}?${query}` : base;
}
