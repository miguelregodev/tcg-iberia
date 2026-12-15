'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { CATALOG_LANGUAGES, CATALOG_LANGUAGE_FLAGS, catalogHref, type CatalogGame } from '@/lib/products/catalog-filters';

interface Props {
  category: string;
  wholesale: boolean;
  onClose: () => void;
  /** Desktop dropdown or mobile accordion styling; both share the same data. */
  variant?: 'desktop' | 'mobile';
}

const LANGUAGE_PANEL_WIDTH = 160;

function Arrow() {
  return (
    <span className="relative z-10 ml-auto opacity-0 -translate-x-2 transition-all duration-300 group-hover:opacity-100 group-hover:translate-x-0 text-premium-gold">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <polyline points="9 18 15 12 9 6" />
      </svg>
    </span>
  );
}

/** Category → TCG → language submenu, built from live catalogue facets. */
export function LanguageSubmenu({ category, wholesale, onClose, variant = 'mobile' }: Props) {
  const [games, setGames] = useState<CatalogGame[] | null>(null);
  const [error, setError] = useState(false);
  const [hoveredGame, setHoveredGame] = useState<string | null>(null);
  const [focusedGame, setFocusedGame] = useState<string | null>(null);
  const [opensLeft, setOpensLeft] = useState(false);
  const gameListRef = useRef<HTMLDivElement>(null);
  const path = `/${category}`;
  const mobile = variant === 'mobile';
  const activeGame = hoveredGame ?? focusedGame;

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ category });
    if (wholesale) params.set('b2b', '1');
    fetch(`/api/products/facets?${params}`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(`Catalogue facets request failed (${response.status})`);
        const data: CatalogGame[] = await response.json();
        if (!controller.signal.aborted) setGames(data);
      })
      .catch((cause) => {
        if (controller.signal.aborted) return;
        console.error(cause);
        setError(true);
      });
    return () => controller.abort();
  }, [category, wholesale]);

  const item = (href: string, label: ReactNode, flag?: string, delay = 0) => mobile ? (
    <div key={href} className="animate-menu-item" style={{ animationDelay: `${delay}ms` }}>
      <Link href={href} onClick={onClose}
        className="group relative flex items-center gap-3 px-3 py-2.5 rounded-lg overflow-hidden transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-premium-gold">
        <span className="absolute inset-0 -translate-x-full bg-dark-surfaceHover shadow-sm transition-transform duration-300 ease-out group-hover:translate-x-0" />
        {flag && <Image src={flag} width={24} height={16} alt=""
          className="relative z-10 w-6 h-4 rounded object-cover shadow-sm transition-transform duration-300 ease-out group-hover:scale-110 group-hover:-rotate-3" />}
        <span className="relative z-10 text-sm text-text-secondary font-medium tracking-wide transition-all duration-300 group-hover:text-premium-gold group-hover:translate-x-0.5">
          {label}
        </span>
        <Arrow />
      </Link>
    </div>
  ) : (
    <Link key={href} href={href} onClick={onClose}
      className="flex items-center gap-2 px-3 py-2.5 rounded-lg text-sm font-medium text-text-secondary hover:text-premium-gold hover:bg-dark-surfaceHover transition-colors">
      {flag && <Image src={flag} width={20} height={14} alt="" className="w-5 h-3.5 object-cover rounded-sm" />}
      {label}
    </Link>
  );

  const status = (text: string) => (
    <p role="status" className="px-3 py-2.5 text-sm text-text-secondary">{text}</p>
  );

  const positionLanguagePanel = () => {
    if (!gameListRef.current) return;
    const { left, right } = gameListRef.current.getBoundingClientRect();
    setOpensLeft(right + LANGUAGE_PANEL_WIDTH > document.documentElement.clientWidth
      && left >= LANGUAGE_PANEL_WIDTH);
  };

  const content = (
    <>
      {item(path, 'Ver todo')}
      {error ? status('No se han podido cargar los juegos.')
        : !games ? status('Cargando juegos…')
          : mobile ? games.map((game, index) => (
            <details key={game.slug} className="group/game animate-menu-item"
              style={{ animationDelay: `${(index + 1) * 60}ms` }}>
              <summary className={`flex items-center gap-2 cursor-pointer list-none px-3 py-2.5 rounded-lg text-sm font-medium tracking-wide text-text-secondary hover:text-premium-gold hover:bg-dark-surfaceHover transition-colors [&::-webkit-details-marker]:hidden`}>
                {game.name}
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
                  className="ml-auto transition-transform duration-200 group-open/game:rotate-90">
                  <polyline points="9 18 15 12 9 6" />
                </svg>
              </summary>
              <div className="ml-3 pl-2 border-l border-premium-gold/30">
                {item(catalogHref(path, { tcg: game.slug }), 'Todos los idiomas')}
                {game.languages.map((language, languageIndex) =>
                  item(catalogHref(path, { tcg: game.slug, language }), CATALOG_LANGUAGES[language],
                    CATALOG_LANGUAGE_FLAGS[language], (languageIndex + 1) * 60))}
              </div>
            </details>
          ))
            : games.map((game) => {
              const isOpen = activeGame === game.slug;
              return (
                <div key={game.slug} className="flex"
                  onMouseEnter={() => {
                    positionLanguagePanel();
                    setHoveredGame(game.slug);
                  }}
                  onMouseLeave={() => setHoveredGame(null)}
                  onFocus={(event) => {
                    positionLanguagePanel();
                    setFocusedGame(game.slug);
                    if (!event.currentTarget.contains(event.relatedTarget)) setHoveredGame(null);
                  }}
                  onBlur={(event) => {
                    if (!event.currentTarget.contains(event.relatedTarget)) setFocusedGame(null);
                  }}>
                  <button type="button" aria-expanded={isOpen}
                    className="flex w-full items-center gap-2 px-3 py-2.5 rounded-lg text-left text-sm font-medium text-text-secondary hover:text-premium-gold hover:bg-dark-surfaceHover focus-visible:outline focus-visible:outline-2 focus-visible:outline-premium-gold transition-colors">
                    {game.name}
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
                      className={`ml-auto ${isOpen && opensLeft ? 'rotate-180' : ''}`}>
                      <polyline points="9 18 15 12 9 6" />
                    </svg>
                  </button>
                  {isOpen && (
                    // The outer dropdown anchors the flyout outside the scroller; padding bridges the hover gap.
                    <div className={`absolute z-10 self-start ${opensLeft ? 'right-[calc(100%-2rem)] pr-8' : 'left-[calc(100%-2rem)] pl-8'}`}>
                      <div style={{ width: LANGUAGE_PANEL_WIDTH }}
                        className="max-h-[40vh] overflow-y-auto rounded-xl border border-dark-border bg-dark-surface p-1 shadow-elevated">
                        {game.languages.map((language) =>
                          item(catalogHref(path, { tcg: game.slug, language }), CATALOG_LANGUAGES[language],
                            CATALOG_LANGUAGE_FLAGS[language]))}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
    </>
  );

  return mobile ? (
    <div className="ml-4 mt-1 mb-2 pl-4 pr-2 py-2 space-y-0.5 border-l-2 border-premium-gold/40 bg-gradient-to-r from-dark-surfaceHover/60 to-transparent rounded-r-lg">
      {content}
    </div>
  ) : (
    <div ref={gameListRef} className="max-h-[60vh] space-y-0.5 overflow-y-auto p-1">{content}</div>
  );
}
