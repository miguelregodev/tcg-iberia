import { Children, isValidElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ setCopyState: vi.fn() }));
vi.mock('react', async (importOriginal) => ({
  ...await importOriginal<typeof import('react')>(),
  useState: () => ['idle', mocks.setCopyState],
}));

import { CopyToClipboardButton, formatShippingAddress } from './CopyToClipboardButton';

const address = {
  shippingAddress: 'Calle de prueba 1',
  shippingPostalCode: '28001',
  shippingLocality: 'Madrid',
  shippingCity: 'Madrid',
  shippingProvince: 'Madrid',
};

beforeEach(() => {
  mocks.setCopyState.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('order copy buttons', () => {
  it.each([
    ['test@example.test', 'el correo electrónico'],
    ['Cliente de prueba', 'el nombre'],
  ])('copies %s without expanding or collapsing the order row', async (value, label) => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    const stopPropagation = vi.fn();
    const element = CopyToClipboardButton({ value, label });
    const button = Children.toArray(element.props.children)[0];
    if (!isValidElement<{ onClick: (event: { stopPropagation: () => void }) => void }>(button)) {
      throw new Error('Copy button not found');
    }

    button.props.onClick({ stopPropagation });
    expect(stopPropagation).toHaveBeenCalledOnce();
    expect(writeText).toHaveBeenCalledWith(value);
    await vi.waitFor(() => expect(mocks.setCopyState).toHaveBeenCalledWith('copied'));
  });

  it('reports clipboard failures', async () => {
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) } });
    const element = CopyToClipboardButton({ value: '123', label: 'el teléfono' });
    const button = Children.toArray(element.props.children)[0];
    if (!isValidElement<{ onClick: (event: { stopPropagation: () => void }) => void }>(button)) {
      throw new Error('Copy button not found');
    }

    button.props.onClick({ stopPropagation: vi.fn() });
    await vi.waitFor(() => expect(mocks.setCopyState).toHaveBeenCalledWith('error'));
  });
});

describe('formatShippingAddress', () => {
  it('includes the full address without repeating a city equal to the locality', () => {
    expect(formatShippingAddress(address)).toBe('Calle de prueba 1\n28001 Madrid\nMadrid');
  });

  it('includes a different city or a city without a locality', () => {
    expect(formatShippingAddress({ ...address, shippingLocality: 'Alcalá' }))
      .toBe('Calle de prueba 1\n28001 Alcalá, Madrid\nMadrid');
    expect(formatShippingAddress({ ...address, shippingLocality: '' }))
      .toBe('Calle de prueba 1\n28001 Madrid\nMadrid');
  });
});
