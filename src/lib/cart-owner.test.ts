import { describe, expect, it } from 'vitest';
import { CART_OWNER_STORAGE_KEY, readCartOwner, shouldClearCartForB2BSession } from './cart-owner';

describe('cart owner', () => {
  it('clears a guest/retail cart when a B2B session starts, but keeps B2B and legacy carts', () => {
    expect(shouldClearCartForB2BSession('retail', 2)).toBe(true);
    expect(shouldClearCartForB2BSession('retail', 0)).toBe(false);
    expect(shouldClearCartForB2BSession('b2b', 2)).toBe(false);
    expect(shouldClearCartForB2BSession(null, 2)).toBe(false);
  });

  it('ignores unknown stored values', () => {
    const storage = (value: string | null) => ({ getItem: (key: string) => (key === CART_OWNER_STORAGE_KEY ? value : null) });
    expect(readCartOwner(storage('b2b'))).toBe('b2b');
    expect(readCartOwner(storage('retail'))).toBe('retail');
    expect(readCartOwner(storage('admin'))).toBeNull();
  });
});
