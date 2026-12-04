import { describe, expect, it } from 'vitest';
import { availableB2bVariants, defaultB2bVariant, getB2bVariant, lowestB2bPrice } from './variants';
import { cartLineKey, mergeB2bCartLine } from './cart';
import type { Product } from '@/types';
import { parseB2bPrice, parseStock } from './product-input';
import { parseOrderLines, priceB2bOrder, type PricingProduct } from './pricing';
import { readOrderItems } from './snapshots';
import { isOrderItemSnapshot } from '@/lib/orders/items';

const product: PricingProduct = {
  id: 'a', name: 'Box', slug: 'box', language: 'JAPANESE', imageUrl: null, visible: true,
  b2bPrice: 121, b2bPriceNoShrink: 108.9, stock: 4, noShrinkStock: 2,
};

describe('B2B availability and selection', () => {
  it('defaults to No Shrink, then Sealed, then unavailable without public-price fallback', () => {
    expect(defaultB2bVariant(product)).toBe('NO_SHRINK');
    expect(defaultB2bVariant({ ...product, noShrinkStock: 0 })).toBe('SEALED');
    expect(defaultB2bVariant({ ...product, stock: 0, noShrinkStock: 0 })).toBeNull();
    expect(defaultB2bVariant({ ...product, b2bPriceNoShrink: null })).toBe('SEALED');
    expect(defaultB2bVariant({ ...product, b2bPrice: null })).toBe('NO_SHRINK');
  });

  it('switches price and stock together and excludes unavailable options', () => {
    expect(getB2bVariant(product, 'SEALED')).toMatchObject({ price: 121, stock: 4 });
    expect(getB2bVariant(product, 'NO_SHRINK')).toMatchObject({ price: 108.9, stock: 2 });
    expect(availableB2bVariants({ ...product, noShrinkStock: 0 }).map((v) => v.variant)).toEqual(['SEALED']);
    expect(availableB2bVariants({ ...product, b2bPrice: 0, b2bPriceNoShrink: NaN })).toEqual([]);
  });

  it('uses the lowest configured price, even when that variant is out of stock', () => {
    expect(lowestB2bPrice(product)).toBe(108.9);
    expect(lowestB2bPrice({ ...product, noShrinkStock: 0 })).toBe(108.9);
    expect(lowestB2bPrice({ ...product, b2bPriceNoShrink: 150 })).toBe(121);
    expect(lowestB2bPrice({ ...product, stock: 0, noShrinkStock: 0 })).toBe(108.9);
    expect(lowestB2bPrice({ ...product, b2bPrice: null, b2bPriceNoShrink: null })).toBeNull();
  });
});

describe('variant cart and order snapshots', () => {
  it('merges matching variants and keeps different variants as separate lines', () => {
    const catalogProduct = { id: 'a' } as Product;
    const sealed = mergeB2bCartLine([], catalogProduct, 1, 'SEALED');
    const mixed = mergeB2bCartLine(sealed, catalogProduct, 2, 'NO_SHRINK');
    const result = mergeB2bCartLine(mixed, catalogProduct, 2, 'SEALED');
    expect(result.map((line) => [cartLineKey(line), line.quantity])).toEqual([['a:SEALED', 3], ['a:NO_SHRINK', 2]]);
    expect(cartLineKey({ product: catalogProduct, quantity: 1 })).toBe('a:SEALED');
  });

  it('defaults legacy lines to Sealed, rejects invalid variants and never merges different variants', () => {
    const result = parseOrderLines([
      { productId: 'a', quantity: 1 },
      { productId: 'a', quantity: 2, variant: 'NO_SHRINK', price: 0.01 },
      { productId: 'a', quantity: 1, variant: 'NO_SHRINK' },
    ], { strict: false, allowDiscount: false });
    expect(result.lines.map((l) => [l.variant, l.quantity])).toEqual([['SEALED', 1], ['NO_SHRINK', 3]]);
    expect(parseOrderLines([{ productId: 'a', quantity: 1, variant: 'LIVE_OPENING' }], { strict: false, allowDiscount: false }).errors).toHaveLength(1);
    expect(parseOrderLines([{ productId: 'a', quantity: '1.9' }], { strict: false, allowDiscount: false }).errors).toHaveLength(1);
  });

  it('prices the chosen variant server-side, enforces its stock, and freezes history', () => {
    const result = priceB2bOrder([
      { productId: 'a', quantity: 2, variant: 'NO_SHRINK', discountPercent: 0 },
      { productId: 'a', quantity: 3, variant: 'SEALED', discountPercent: 0 },
    ], new Map([['a', product]]));
    expect(result.items.map((i) => [i.variant, i.unitPriceEur, i.lineTotal])).toEqual([['NO_SHRINK', 90, 180], ['SEALED', 100, 300]]);
    expect(priceB2bOrder([{ productId: 'a', quantity: 3, variant: 'NO_SHRINK', discountPercent: 0 }], new Map([['a', product]])).rejections).toHaveLength(1);
    const snapshot = JSON.parse(JSON.stringify(result.items));
    const changed = { ...product, name: 'Changed', b2bPriceNoShrink: 242 };
    expect(changed.name).not.toBe(readOrderItems(snapshot)[0].name);
    expect(readOrderItems(snapshot)[0]).toMatchObject({ name: 'Box', variant: 'NO_SHRINK', unitPriceEur: 90 });
    expect(readOrderItems([{ productId: 'a', name: 'Old' }])[0].variant).toBe('SEALED');
  });
});

describe('admin input and B2C isolation', () => {
  it('rejects negative, fractional or malformed stock and invalid prices', () => {
    for (const value of [-1, 1.5, '2x', null, '', true]) expect(() => parseStock(value)).toThrow();
    for (const value of [-1, 0, NaN, 1.234, true]) expect(() => parseB2bPrice(value)).toThrow();
    expect(parseStock('2')).toBe(2);
    expect(parseB2bPrice('12.10')).toBe(12.1);
    expect(parseB2bPrice(null)).toBeNull();
  });

  it('rejects No Shrink in retail order inputs while preserving Sealed/live opening', () => {
    const line = { id: 'a', name: 'Box', quantity: 1, price: 100 };
    expect(isOrderItemSnapshot(line)).toBe(true);
    expect(isOrderItemSnapshot({ ...line, id: 'a_live' })).toBe(true);
    expect(isOrderItemSnapshot({ ...line, variant: 'NO_SHRINK' })).toBe(false);
    expect(isOrderItemSnapshot({ ...line, id: 'a_no_shrink' })).toBe(false);
  });
});
