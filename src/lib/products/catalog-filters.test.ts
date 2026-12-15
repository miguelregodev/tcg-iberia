import { describe, expect, it } from 'vitest';
import { catalogHref, parseCatalogFilters, parseCatalogSegments } from './catalog-filters';

describe('parseCatalogFilters', () => {
  it('accepts the old Yu-Gi-Oh slug while generating canonical catalogue links', () => {
    const filters = parseCatalogFilters({ category: 'booster-boxes', tcg: 'yugi-oh', language: 'SPANISH', q: 'dark magician' });
    expect(filters).toEqual({ category: 'booster-boxes', tcg: 'yu-gi-oh', language: 'SPANISH', q: 'dark magician' });
    expect(catalogHref('/booster-boxes', { ...filters, category: undefined }))
      .toBe('/booster-boxes/yu-gi-oh/spanish?q=dark+magician');
  });

  it('drops game and language for categories without game filters', () => {
    expect(parseCatalogFilters({ category: 'accesorios', tcg: 'pokemon', language: 'JAPANESE', q: 'sleeves' }))
      .toEqual({ category: 'accesorios', q: 'sleeves' });
    expect(parseCatalogFilters({ category: 'booster-boxes', tcg: 'pokemon', language: 'JAPANESE' }))
      .toMatchObject({ tcg: 'pokemon', language: 'JAPANESE' });
  });
});

describe('catalogHref', () => {
  it('uses SEO path segments for TCG and language on category pages', () => {
    expect(catalogHref('/booster-boxes', { tcg: 'one-piece', language: 'JAPANESE' })).toBe('/booster-boxes/one-piece/japanese');
    expect(catalogHref('/booster-packs', { tcg: 'dragon-ball' })).toBe('/booster-packs/dragon-ball');
    expect(catalogHref('/etbs', { tcg: 'pokemon', language: 'ENGLISH', q: 'charizard ex' })).toBe('/etbs/pokemon/english?q=charizard+ex');
  });

  it('keeps legacy language-only URLs and query-based search/B2B URLs', () => {
    expect(catalogHref('/booster-boxes', { language: 'JAPANESE' })).toBe('/booster-boxes?language=JAPANESE');
    expect(catalogHref('/search', { tcg: 'pokemon', language: 'KOREAN' })).toBe('/search?tcg=pokemon&language=KOREAN');
    expect(catalogHref('/b2b-catalog', { category: 'booster-boxes', tcg: 'pokemon' })).toBe('/b2b-catalog?category=booster-boxes&tcg=pokemon');
  });
});

describe('parseCatalogSegments', () => {
  it('round-trips the URLs built by catalogHref', () => {
    expect(parseCatalogSegments(undefined)).toEqual({});
    expect(parseCatalogSegments(['one-piece'])).toEqual({ tcg: 'one-piece' });
    expect(parseCatalogSegments(['one-piece', 'japanese'])).toEqual({ tcg: 'one-piece', language: 'JAPANESE' });
  });

  it('rejects unknown languages, malformed slugs and extra segments', () => {
    expect(parseCatalogSegments(['pokemon', 'klingon'])).toBeNull();
    expect(parseCatalogSegments(['Pokemon'])).toBeNull();
    expect(parseCatalogSegments(['pokemon', 'english', 'extra'])).toBeNull();
  });
});
