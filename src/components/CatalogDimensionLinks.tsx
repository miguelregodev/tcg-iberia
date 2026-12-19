import Link from 'next/link';
import Form from 'next/form';
import Image from 'next/image';
import { CATALOG_LANGUAGES, CATALOG_LANGUAGE_FLAGS, catalogHref, type CatalogFilters, type CatalogGame } from '@/lib/products/catalog-filters';
import { CATEGORY_RULES } from '@/lib/products/categories';

interface CatalogDimensionLinksProps {
  path: string;
  filters: CatalogFilters;
  facets: CatalogGame[];
  showCategories?: boolean;
}

export function CatalogDimensionLinks({ path, filters, facets, showCategories }: CatalogDimensionLinksProps) {
  const game = facets.find(({ slug }) => slug === filters.tcg);
  const languages = filters.tcg
    ? game?.languages ?? []
    : [...new Set(facets.flatMap((entry) => entry.languages))];
  const pill = (active: boolean) =>
    `px-3 py-1.5 rounded-full text-xs font-semibold uppercase tracking-wide border transition-colors ${
      active ? 'bg-premium-gold text-dark-bg border-premium-gold shadow-sm'
        : 'bg-dark-surfaceHover text-text-secondary border-dark-border hover:text-text-primary'
    }`;
  const [formAction, formQuery] = catalogHref(path, { ...filters, category: showCategories ? filters.category : undefined, q: undefined }).split('?');
  const formHidden = new URLSearchParams(formQuery);
  return (
    <div className="mt-6 space-y-3">
      {showCategories && (
        <nav className="flex flex-wrap gap-2" aria-label="Categoría">
          <Link className={pill(!filters.category)} aria-current={!filters.category ? 'true' : undefined}
            href={catalogHref(path, { q: filters.q })}>Todas las categorías</Link>
          {CATEGORY_RULES.map(({ href, label }) => {
            const category = href.slice(1);
            return <Link key={category} className={pill(filters.category === category)}
              aria-current={filters.category === category ? 'true' : undefined}
              href={catalogHref(path, { category, q: filters.q })}>{label}</Link>;
          })}
        </nav>
      )}
      {(facets.length > 0 || filters.tcg) && (
        <nav className="flex flex-wrap gap-2" aria-label="Juego">
          <Link className={pill(!filters.tcg)} aria-current={!filters.tcg ? 'true' : undefined}
            href={catalogHref(path, { category: filters.category, q: filters.q })}>Todos los juegos</Link>
          {facets.map(({ slug, name }) => (
            <Link key={slug} className={pill(filters.tcg === slug)}
              aria-current={filters.tcg === slug ? 'true' : undefined}
              href={catalogHref(path, { category: filters.category, tcg: slug, q: filters.q })}>{name}</Link>
          ))}
        </nav>
      )}
      {((filters.tcg && languages.length > 0) || filters.language) && (
        <nav className="flex flex-wrap gap-2" aria-label="Idioma">
          <Link className={pill(!filters.language)} aria-current={!filters.language ? 'true' : undefined}
            href={catalogHref(path, { ...filters, language: undefined })}>Todos los idiomas</Link>
          {(Object.keys(CATALOG_LANGUAGES) as NonNullable<CatalogFilters['language']>[])
            .filter((language) => languages.includes(language))
            .map((language) => (
              <Link key={language} className={`inline-flex items-center gap-2 ${pill(filters.language === language)}`}
                aria-current={filters.language === language ? 'true' : undefined}
                href={catalogHref(path, { ...filters, language })}>
                <Image src={CATALOG_LANGUAGE_FLAGS[language]} width={16} height={12} alt="" className="w-4 h-3 object-cover rounded-sm" />
                {CATALOG_LANGUAGES[language]}
              </Link>
            ))}
        </nav>
      )}
      <Form action={formAction} className="flex flex-wrap gap-2" role="search">
        {Array.from(formHidden, ([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
        <input key={filters.q} name="q" defaultValue={filters.q} maxLength={100}
          aria-label="Buscar en el catálogo" placeholder="Buscar en el catálogo"
          className="rounded-lg border border-dark-border bg-dark-surface px-3 py-1.5 text-sm" />
        <button type="submit" className={pill(false)}>Buscar</button>
        {filters.q && <Link className={pill(false)} href={catalogHref(path, { ...filters, q: undefined })}>Borrar búsqueda</Link>}
      </Form>
    </div>
  );
}
