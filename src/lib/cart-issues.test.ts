import { describe, expect, it } from 'vitest';
import { cartLineKey, reconcileB2bCartDraft, summarizeB2bCartRejections } from '@/lib/b2b/cart';
import { computeRetailCartIssues, describeCartLineIssue } from './cart-issues';
import type { Product } from '@/types';

const line = (id: string, quantity: number, variant: 'SEALED' | 'NO_SHRINK' = 'SEALED') => ({
  product: { id, name: id } as Product,
  quantity,
  variant,
});

describe('computeRetailCartIssues', () => {
  it('flags unavailable lines and shares stock between Sellado and Apertura en Directo in cart order', () => {
    const items = [line('a', 1), line('a_live', 2), line('b', 3), line('c', 9)];
    const stock = new Map([
      ['a', { canPurchase: true, stock: 2 }],
      ['b', { canPurchase: false, stock: 0 }],
    ]);
    expect(computeRetailCartIssues(items, stock, cartLineKey)).toEqual({
      [cartLineKey(items[1])]: { reason: 'insufficient_stock', available: 1 },
      [cartLineKey(items[2])]: { reason: 'unavailable' },
    });
  });
});

describe('describeCartLineIssue', () => {
  it('asks to remove sold-out lines and only reveals exact stock when allowed', () => {
    expect(describeCartLineIssue({ reason: 'insufficient_stock', available: 0 }, { showStock: true })).toMatch(/Elimínalo/);
    expect(describeCartLineIssue({ reason: 'insufficient_stock', available: 2 }, { showStock: true })).toMatch(/quedan 2 unidades/);
    expect(describeCartLineIssue({ reason: 'insufficient_stock', available: 2 }, { showStock: false })).not.toMatch(/2/);
    expect(describeCartLineIssue({ reason: 'no_price' }, { showStock: true })).toMatch(/Sin precio.*Elimínalo/);
  });
});

describe('summarizeB2bCartRejections', () => {
  it('names each rejected product under its reason, including variants without a price', () => {
    const message = summarizeB2bCartRejections([
      { productId: 'a', variant: 'NO_SHRINK', reason: 'no_price' },
      { productId: 'b', reason: 'insufficient_stock', available: 2 },
      { productId: 'c', reason: 'insufficient_stock', available: 0 },
    ], (r) => r.productId.toUpperCase());
    expect(message).toBe('Agotados o no disponibles: C. Sin precio mayorista: A. Sin stock suficiente: B. Elimina o reduce los productos marcados para continuar.');
  });
});

describe('reconcileB2bCartDraft', () => {
  const apply = (l: ReturnType<typeof line>, item: { quantity: number }) => ({ ...l, quantity: item.quantity });

  it('keeps rejected lines flagged, lets reductions stick and reverts rejected increases or additions', () => {
    const current = [line('ok', 1), line('sold', 3), line('low', 2, 'NO_SHRINK')];
    const draft = [line('ok', 1), line('sold', 2), line('low', 4, 'NO_SHRINK'), line('new', 1)];
    const result = reconcileB2bCartDraft(
      current,
      draft,
      [{ productId: 'ok', variant: 'SEALED', quantity: 1 }],
      [
        { productId: 'sold', variant: 'SEALED', reason: 'insufficient_stock', available: 0 },
        { productId: 'low', variant: 'NO_SHRINK', reason: 'insufficient_stock', available: 1 },
        { productId: 'new', variant: 'SEALED', reason: 'unavailable' },
      ],
      apply,
    );
    expect(result.lines.map((l) => [l.product.id, l.quantity])).toEqual([['ok', 1], ['sold', 2], ['low', 2]]);
    expect(result.issues).toEqual({
      [cartLineKey(draft[1])]: { reason: 'insufficient_stock', available: 0 },
      [cartLineKey(draft[2])]: { reason: 'insufficient_stock', available: 1 },
    });
    expect(result.blocked).toBe(true);
  });

  it('is not blocked when only previously flagged lines remain rejected', () => {
    const current = [line('ok', 1), line('sold', 1)];
    const result = reconcileB2bCartDraft(
      current,
      current,
      [{ productId: 'ok', quantity: 1 }],
      [{ productId: 'sold', variant: 'SEALED', reason: 'insufficient_stock', available: 0 }],
      apply,
    );
    expect(result.blocked).toBe(false);
    expect(result.lines).toHaveLength(2);
  });
});
