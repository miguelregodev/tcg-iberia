/**
 * Records who filled the stored cart so a B2B login never inherits a cart built
 * by a guest or retail (B2C) shopper. Retail logins keep the guest cart.
 */
export type CartOwner = 'b2b' | 'retail';

export const CART_OWNER_STORAGE_KEY = 'tcg-iberia-cart-owner';

export function readCartOwner(storage: Pick<Storage, 'getItem'>): CartOwner | null {
  const value = storage.getItem(CART_OWNER_STORAGE_KEY);
  return value === 'b2b' || value === 'retail' ? value : null;
}

/** Carts saved before the owner marker existed are kept to avoid wiping legitimate B2B carts. */
export function shouldClearCartForB2BSession(owner: CartOwner | null, itemCount: number): boolean {
  return owner === 'retail' && itemCount > 0;
}
