import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SearchableSelect, type SearchableOption } from './SearchableSelect';

const options: SearchableOption<null>[] = [
  { value: 'a', label: 'Tienda Alfa', keywords: 'alfa@example.test', data: null },
  { value: 'b', label: 'Tienda Alfa', keywords: 'otra@example.test', data: null },
  { value: 'c', label: 'Tienda Beta', keywords: 'beta@example.test', data: null },
];

describe('SearchableSelect selected recipients', () => {
  it('renders every selected option as a separately identifiable removable chip', () => {
    const html = renderToStaticMarkup(<SearchableSelect
      id="recipients"
      label="Buscar cliente"
      options={options}
      selectedValues={['a', 'b']}
      maxVisible={1}
      onSelect={() => {}}
      renderOption={(option) => option.label}
    />);

    expect(html).toContain('aria-label="Quitar Tienda Alfa (alfa@example.test)"');
    expect(html).toContain('aria-label="Quitar Tienda Alfa (otra@example.test)"');
    expect(html).not.toContain('Quitar Tienda Beta');
  });

  it('does not render selected chips in single-select mode', () => {
    const html = renderToStaticMarkup(<SearchableSelect
      id="recipient"
      label="Buscar cliente"
      options={options}
      onSelect={() => {}}
      renderOption={(option) => option.label}
    />);

    expect(html).not.toContain('Quitar Tienda');
  });

  it('retains selected chips and the query when remote results change', () => {
    const html = renderToStaticMarkup(<SearchableSelect
      id="products"
      label="Productos destacados"
      options={[options[2]]}
      selectedValues={['a']}
      selectedOptions={[options[0]]}
      initialQuery="Beta"
      onQueryChange={() => {}}
      onSelect={() => {}}
      renderOption={(option) => option.label}
    />);

    expect(html).toContain('aria-label="Quitar Tienda Alfa (alfa@example.test)"');
    expect(html).toContain('value="Beta"');
    expect(html).not.toContain('Quitar Tienda Beta');
  });
});
