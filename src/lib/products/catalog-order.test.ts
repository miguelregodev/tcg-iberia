import { describe, expect, it } from 'vitest';
import { withUnavailableProductsLast } from './catalog-order';
import { DEFAULT_PRICE_OPTIONS, filterAndSortByPrice } from './price-filter';
import { getProductInventoryState } from './state';

describe('retail catalog order', () => {
  const now = new Date('2026-01-01');
  const products = [
    { id: 'sold-out', stock: 0, price: 5 },
    { id: 'low-stock', stock: 1, price: 50 },
    { id: 'sold-out-preorder', stock: 0, releaseDate: '2027-01-01', price: 10 },
    { id: 'preorder', stock: 5, releaseDate: '2027-01-01', price: 20 },
    { id: 'in-stock', stock: 20, price: 30 },
  ].map((product) => ({ ...product, available: getProductInventoryState(product, now).canPurchase }));

  it('keeps the configured priority order within each stock group', () => {
    expect(withUnavailableProductsLast(products).map(({ id }) => id))
      .toEqual(['low-stock', 'preorder', 'in-stock', 'sold-out', 'sold-out-preorder']);
    expect(products[0].id).toBe('sold-out');
  });

  it('keeps sold-out products last when sorting by price', () => {
    const priceSorted = filterAndSortByPrice(products, { ...DEFAULT_PRICE_OPTIONS, sort: 'price-asc' }, (product) => product.price);
    expect(withUnavailableProductsLast(priceSorted).map(({ id }) => id))
      .toEqual(['preorder', 'in-stock', 'low-stock', 'sold-out', 'sold-out-preorder']);
  });
});
