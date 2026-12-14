'use client';

/**
 * Searchable select (ARIA 1.2 combobox + listbox). Shows every option when
 * focused/opened and filters as the admin types (accent- and case-insensitive,
 * every typed word must match the option's label or keywords).
 *
 * Keyboard: ↓/↑ move, Enter selects, Escape closes (without closing the
 * surrounding modal), Tab leaves.
 * With selectedValues, selected options appear as removable chips and selection
 * toggles without clearing or closing the list.
 *
 * Browser autofill / form-history suggestions are suppressed: autocomplete
 * off, a random non-semantic `name`, password-manager ignore hints, and the
 * descriptive help text kept out of the label/placeholder (Chrome's autofill
 * heuristics scan those for words like "email" or "empresa"). Only the first `maxVisible` matches are
 * rendered to keep large catalogs fast.
 */

import React, { useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { inputClass } from './B2bOrderUi';

export interface SearchableOption<T> {
  value: string;
  label: string;
  /** Extra text matched by the filter (email, NIF, SKU…). */
  keywords?: string;
  disabled?: boolean;
  data: T;
}

interface SearchableSelectProps<T> {
  id: string;
  label: string;
  /** Help text shown under the input (linked via aria-describedby). */
  hint?: string;
  options: SearchableOption<T>[];
  onSelect: (option: SearchableOption<T>) => void;
  /** Enables multiple selection and chips; onSelect toggles membership in the caller. */
  selectedValues?: string[];
  /** Selected options retained separately from the current remote search results. */
  selectedOptions?: SearchableOption<T>[];
  renderOption: (option: SearchableOption<T>) => ReactNode;
  placeholder?: string;
  loading?: boolean;
  emptyMessage?: string;
  /** Keep the typed text after selecting (false = clear, e.g. to add several products). */
  keepQueryOnSelect?: boolean;
  maxVisible?: number;
  /** When supplied, options are filtered by the caller instead of locally. */
  onQueryChange?: (query: string) => void;
  initialQuery?: string;
  maxLength?: number;
  /** Offer a manual entry only when a non-empty query has no matches. */
  onCreateOption?: (name: string) => void;
}

export function normalizeSearch(text: string): string {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

export function SearchableSelect<T>({
  id,
  label,
  hint,
  options,
  onSelect,
  selectedValues,
  selectedOptions,
  renderOption,
  placeholder,
  loading = false,
  emptyMessage = 'Sin resultados',
  keepQueryOnSelect = false,
  maxVisible = 100,
  onQueryChange,
  initialQuery = '',
  maxLength,
  onCreateOption,
}: SearchableSelectProps<T>) {
  const listId = useId();
  const [query, setQuery] = useState(initialQuery);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const index = useMemo(
    () => options.map((o) => ({ option: o, haystack: normalizeSearch(`${o.label} ${o.keywords ?? ''}`) })),
    [options]
  );

  const displayedSelectedOptions = useMemo(() => {
    if (!selectedValues) return [];
    const values = new Set(selectedValues);
    return (selectedOptions ?? options).filter((option) => values.has(option.value));
  }, [options, selectedOptions, selectedValues]);

  const { matches, total } = useMemo(() => {
    const tokens = normalizeSearch(query).split(/\s+/).filter(Boolean);
    const all = onQueryChange || tokens.length === 0 ? index : index.filter((e) => tokens.every((t) => e.haystack.includes(t)));
    return { matches: all.slice(0, maxVisible).map((e) => e.option), total: all.length };
  }, [index, query, maxVisible, onQueryChange]);

  const canCreate = !!onCreateOption && !loading && total === 0 && query.trim().length > 0;
  const createOption = () => {
    if (!canCreate) return;
    onCreateOption?.(query.trim());
    setQuery('');
    onQueryChange?.('');
    setOpen(false);
  };

  const scrollIntoView = (i: number) => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${i}"]`)?.scrollIntoView({ block: 'nearest' });
  };

  const move = (delta: number) => {
    if (matches.length === 0) return;
    let next = active;
    for (let step = 0; step < matches.length; step++) {
      next = (next + delta + matches.length) % matches.length;
      if (!matches[next].disabled) break;
    }
    setActive(next);
    scrollIntoView(next);
  };

  const choose = (option: SearchableOption<T> | undefined) => {
    if (!option || option.disabled) return;
    onSelect(option);
    if (selectedValues) return;
    const nextQuery = keepQueryOnSelect ? option.label : '';
    setQuery(nextQuery);
    onQueryChange?.(nextQuery);
    setOpen(false);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        if (!open) setOpen(true);
        else move(1);
        break;
      case 'ArrowUp':
        e.preventDefault();
        if (!open) setOpen(true);
        else move(-1);
        break;
      case 'Enter':
        if (open) {
          e.preventDefault();
          if (canCreate) createOption();
          else choose(matches[active]);
        }
        break;
      case 'Escape':
        if (open) {
          e.preventDefault();
          e.stopPropagation();
          setOpen(false);
        }
        break;
    }
  };

  const activeId = open && canCreate ? `${listId}-create` : open && matches[active] ? `${listId}-opt-${active}` : undefined;

  return (
    <div
      className="relative"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOpen(false);
      }}
    >
      <label htmlFor={id} className="block text-xs text-text-secondary mb-1">
        {label}
      </label>
      <div className="relative">
        <div className={selectedValues ? 'rounded-lg border border-dark-border bg-dark-bg focus-within:ring-2 focus-within:ring-premium-gold' : ''}>
          {displayedSelectedOptions.length > 0 && (
            <div className="flex max-h-36 flex-wrap gap-1 overflow-y-auto px-2 pt-2">
              {displayedSelectedOptions.map((option) => (
                <span key={option.value} className="flex max-w-full items-center gap-1 rounded border border-dark-border bg-dark-surfaceHover px-2 py-1 text-xs">
                  <span className="min-w-0 break-words">{option.label}</span>
                  <button
                    type="button"
                    aria-label={`Quitar ${option.label}${option.keywords ? ` (${option.keywords})` : ''}`}
                    title={option.keywords ? `${option.label} · ${option.keywords}` : option.label}
                    className="shrink-0 rounded px-1 text-text-primary hover:bg-dark-surface focus-visible:ring-2 focus-visible:ring-premium-gold"
                    onClick={() => {
                      onSelect(option);
                      inputRef.current?.focus();
                      setOpen(false);
                    }}
                  >
                    <span aria-hidden="true">×</span>
                  </button>
                </span>
              ))}
            </div>
          )}
          <input
            ref={inputRef}
            id={id}
            type="text"
            role="combobox"
            aria-expanded={open}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={activeId}
            aria-describedby={hint ? `${listId}-hint` : undefined}
            name={`sel-${listId.replace(/[^a-zA-Z0-9]/g, '')}`}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            maxLength={maxLength}
            data-lpignore="true"
            data-1p-ignore="true"
            data-bwignore="true"
            data-form-type="other"
            className={selectedValues
              ? 'w-full rounded-lg bg-transparent px-3 py-2 pr-9 text-sm text-text-primary placeholder-text-muted focus:outline-none disabled:opacity-60'
              : `${inputClass} pr-9`}
            placeholder={loading ? 'Cargando…' : placeholder}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              onQueryChange?.(e.target.value);
              setActive(0);
              setOpen(true);
            }}
            onFocus={() => setOpen(true)}
            onClick={() => setOpen(true)}
            onKeyDown={onKeyDown}
          />
        </div>
        <button
          type="button"
          tabIndex={-1}
          aria-label={open ? `Cerrar lista de ${label}` : `Abrir lista de ${label}`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setOpen((v) => !v)}
          className={selectedValues
            ? 'absolute bottom-0 right-0 h-9 px-3 text-text-muted hover:text-text-primary'
            : 'absolute inset-y-0 right-0 px-3 text-text-muted hover:text-text-primary'}
        >
          <span aria-hidden="true">{open ? '▲' : '▼'}</span>
        </button>

        {open && (
          <ul
            id={listId}
            ref={listRef}
            role="listbox"
            aria-multiselectable={selectedValues ? true : undefined}
            aria-label={label}
            className="absolute z-20 top-full mt-1 w-full max-h-72 overflow-y-auto rounded-lg border border-dark-borderStrong bg-dark-surface shadow-2xl divide-y divide-dark-border"
          >
            {loading && <li className="px-3 py-2 text-sm text-text-muted">Cargando…</li>}
            {!loading && matches.length === 0 && !canCreate && <li className="px-3 py-2 text-sm text-text-muted">{emptyMessage}</li>}
            {canCreate && (
              <li
                id={`${listId}-create`}
                role="option"
                aria-selected="true"
                onMouseDown={(e) => e.preventDefault()}
                onClick={createOption}
                className="px-3 py-2 text-sm text-text-primary bg-dark-surfaceHover cursor-pointer"
              >
                Añadir «{query.trim()}» manualmente
              </li>
            )}
            {!loading &&
              matches.map((o, i) => (
                <li
                  key={o.value}
                  id={`${listId}-opt-${i}`}
                  data-index={i}
                  role="option"
                  aria-selected={selectedValues ? selectedValues.includes(o.value) : i === active}
                  aria-disabled={o.disabled || undefined}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => choose(o)}
                  className={`px-3 py-2 text-sm ${
                    o.disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'
                  } ${i === active ? 'bg-dark-surfaceHover' : ''}`}
                >
                  {renderOption(o)}
                </li>
              ))}
            {!loading && total > matches.length && (
              <li className="px-3 py-2 text-xs text-text-muted">
                Mostrando {matches.length} de {total}. Escribe para afinar la búsqueda.
              </li>
            )}
          </ul>
        )}
      </div>

      {hint && (
        <p id={`${listId}-hint`} className="mt-1 text-xs text-text-muted">
          {hint}
        </p>
      )}
      <span className="sr-only" aria-live="polite">
        {open && !loading ? canCreate ? 'Sin resultados. Pulsa Enter para añadir el artículo manualmente.' : `${total} resultado${total === 1 ? '' : 's'}` : ''}
      </span>
    </div>
  );
}
