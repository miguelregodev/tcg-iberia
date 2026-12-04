'use client';

import React, { createContext, useContext, useState, useCallback, ReactNode, useMemo, useEffect, useRef } from 'react';
import { B2bOrderLineSnapshot, B2bProductVariant, Product } from '@/types';
import { b2bLineKey } from '@/lib/b2b/variants';
import { cartLineKey, mergeB2bCartLine } from '@/lib/b2b/cart';
import { trackPreorderAddedToCart, trackProductAddedToCart, trackProductRemovedFromCart } from '@/lib/analytics/events';
import { calculateSubtotal, getFreeShippingState } from '@/lib/shipping/free-shipping';
import { getProductInventoryState, getProductQuantityLimit } from '@/lib/products/state';
import { useB2BSession } from '@/context/B2BSessionContext';
import { CART_OWNER_STORAGE_KEY, readCartOwner, shouldClearCartForB2BSession } from '@/lib/cart-owner';

export interface CartItem {
  product: Product;
  quantity: number;
  variant?: B2bProductVariant;
}

interface CartContextType {
  items: CartItem[];
  totalQuantity: number;
  totalPrice: number;
  shippingCost: number;
  finalPrice: number;
  /** Stable id for the current shopping cart, persisted in localStorage. Sent to checkout
   * so a retried/abandoned payment attempt updates the same Order instead of duplicating it. */
  cartId: string;
  /** True once the cart has finished loading from localStorage on mount. */
  isHydrated: boolean;
  error: string | null;
  isRevalidating: boolean;
  revalidateB2bCart: () => Promise<boolean>;
  addToCart: (product: Product, quantity: number, variant?: B2bProductVariant) => Promise<boolean>;
  removeFromCart: (productId: string, variant?: B2bProductVariant) => void;
  updateQuantity: (productId: string, quantity: number, variant?: B2bProductVariant) => void;
  /** Overwrites price/discount of cart lines (keyed by cart product id) with current catalog values. */
  updateItemPricing: (updates: CartPricingUpdate[]) => void;
  clearCart: () => void;
}

export interface CartPricingUpdate {
  productId: string;
  price: number;
  discountPercentage: number | null;
}

const CartContext = createContext<CartContextType | undefined>(undefined);
const CART_STORAGE_KEY = 'tcg-iberia-cart';
const CART_ID_STORAGE_KEY = 'tcg-iberia-cart-id';
const PENDING_CHECKOUT_STORAGE_KEY = 'tcg-iberia-pending-checkout';
// Matches the per-line cap enforced by POST /api/b2b/orders.
const B2B_MAX_QTY_PER_LINE = 999;

interface PendingCheckout {
  orderNumber: string;
  cartId: string;
}

function generateCartId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `cart_${Date.now()}_${Math.random().toString(36).slice(2)}`;
}

/** Records the order created right before the Redsys redirect so the cart can be reconciled later. */
export function rememberPendingCheckout(orderNumber: string, cartId: string): void {
  try {
    const pending: PendingCheckout = { orderNumber, cartId };
    localStorage.setItem(PENDING_CHECKOUT_STORAGE_KEY, JSON.stringify(pending));
  } catch (err) {
    console.error('Failed to save pending checkout to localStorage:', err);
  }
}

function readPendingCheckout(): PendingCheckout | null {
  try {
    const raw = localStorage.getItem(PENDING_CHECKOUT_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as PendingCheckout) : null;
  } catch {
    return null;
  }
}

// Sellado and Apertura en Directo (`_live` suffix) are separate cart lines but
// draw from the same physical stock, so quantity caps must be computed jointly.
function getBaseProductId(productId: string): string {
  return productId.replace(/_live$/, '');
}

function getOtherVariantQuantity(items: CartItem[], productId: string): number {
  const baseId = getBaseProductId(productId);
  return items
    .filter(item => item.product.id !== productId && getBaseProductId(item.product.id) === baseId)
    .reduce((sum, item) => sum + item.quantity, 0);
}

export function CartProvider({ children }: { children: ReactNode }) {
  const { isB2B, loading: b2bLoading } = useB2BSession();
  const [items, setItems] = useState<CartItem[]>([]);
  const [cartId, setCartId] = useState<string>('');
  const [isHydrated, setIsHydrated] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isRevalidating, setIsRevalidating] = useState(false);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const b2bRef = useRef(isB2B);
  b2bRef.current = isB2B;
  const mutationQueue = useRef<Promise<unknown>>(Promise.resolve());
  const cartRevision = useRef(0);

  const mutateB2bCart = useCallback((mutate: (current: CartItem[]) => CartItem[]): Promise<boolean> => {
    const operation = mutationQueue.current.then(async () => {
      if (!b2bRef.current) return false;
      const draft = mutate(itemsRef.current);
      const revision = cartRevision.current;
      setIsRevalidating(true);
      try {
        if (draft.length === 0) {
          itemsRef.current = [];
          setItems([]);
          setError(null);
          return true;
        }
        const response = await fetch('/api/b2b/cart', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ items: draft.map((line) => ({
            productId: line.product.id, variant: line.variant ?? 'SEALED', quantity: line.quantity,
          })) }),
        });
        const data = await response.json() as { error?: string; items: (B2bOrderLineSnapshot & { stock: number })[] };
        if (!response.ok) throw new Error(data.error ?? 'No se pudo validar el carrito.');
        if (!b2bRef.current || revision !== cartRevision.current) return false;
        const updated = data.items.map((line): CartItem => {
          const previous = draft.find((d) => cartLineKey(d) === b2bLineKey(line.productId, line.variant ?? 'SEALED'))!;
          return {
            product: { ...previous.product, name: line.name, imageUrl: line.imageUrl ?? null, price: line.unitPriceEur, stock: line.stock, discountPercentage: null },
            variant: line.variant ?? 'SEALED',
            quantity: line.quantity,
          };
        });
        itemsRef.current = updated;
        setItems(updated);
        localStorage.setItem(CART_OWNER_STORAGE_KEY, 'b2b');
        setError(null);
        return true;
      } catch (err) {
        console.error('Failed to validate B2B cart:', err);
        setError(err instanceof Error ? err.message : 'No se pudo validar el carrito.');
        return false;
      } finally {
        setIsRevalidating(false);
      }
    });
    mutationQueue.current = operation;
    return operation;
  }, []);

  const revalidateB2bCart = useCallback(() => mutateB2bCart((current) => current), [mutateB2bCart]);

  // Load cart (and cart id) from localStorage on mount (client-side only)
  useEffect(() => {
    if (b2bLoading || isHydrated) return;
    try {
      const savedCart = localStorage.getItem(CART_STORAGE_KEY);
      if (savedCart) {
        const parsed = JSON.parse(savedCart) as CartItem[];
        const isWholesaleCart = readCartOwner(localStorage) === 'b2b' ||
          parsed.some((line) => line.variant === 'NO_SHRINK');
        if (!isB2B && isWholesaleCart) {
          localStorage.removeItem(CART_STORAGE_KEY);
        } else {
          setItems(parsed);
        }
      }

      let storedCartId = localStorage.getItem(CART_ID_STORAGE_KEY);
      if (!storedCartId) {
        storedCartId = generateCartId();
        localStorage.setItem(CART_ID_STORAGE_KEY, storedCartId);
      }
      setCartId(storedCartId);
    } catch (err) {
      console.error('Failed to load cart from localStorage:', err);
    }
    setIsHydrated(true);
  }, [b2bLoading, isB2B, isHydrated]);

  // Save cart to localStorage whenever items change
  useEffect(() => {
    if (!isHydrated) return; // Don't save during hydration
    try {
      if (items.length === 0) {
        localStorage.removeItem(CART_STORAGE_KEY);
      } else {
        localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(items));
      }
    } catch (err) {
      console.error('Failed to save cart to localStorage:', err);
    }
  }, [items, isHydrated]);

  const totalQuantity = useMemo(
    () => items.reduce((sum, item) => sum + item.quantity, 0),
    [items]
  );

  const totalPrice = useMemo(
    () =>
      calculateSubtotal(
        items.map((item) => ({
          price: Number(item.product.price),
          quantity: item.quantity,
          discountPercentage: item.product.discountPercentage,
        }))
      ),
    [items]
  );

  const freeShippingState = useMemo(() => getFreeShippingState(totalPrice), [totalPrice]);
  const shippingCost = freeShippingState.shippingCost;
  const finalPrice = totalPrice + shippingCost;

  const addToCart = useCallback(async (product: Product, quantity: number, variant: B2bProductVariant = 'SEALED'): Promise<boolean> => {
    if (isB2B) return mutateB2bCart((current) => mergeB2bCartLine(current, product, quantity, variant));
    if (variant !== 'SEALED') {
      setError('Esta variante solo está disponible para clientes B2B.');
      return false;
    }
    try {
      localStorage.setItem(CART_OWNER_STORAGE_KEY, isB2B ? 'b2b' : 'retail');
    } catch (err) {
      console.error('Failed to save cart owner to localStorage:', err);
    }
    setItems(prevItems => {
      const state = getProductInventoryState({
        stock: product.stock,
        releaseDate: product.releaseDate,
      });
      const stock = Math.max(0, Number(product.stock) || 0);
      const quantityLimit = isB2B ? null : getProductQuantityLimit(state);
      const sharedStockUsed = getOtherVariantQuantity(prevItems, product.id);
      const availableStock = Math.max(0, stock - sharedStockUsed);
      const existingItem = prevItems.find(item => item.product.id === product.id);
      if (existingItem) {
        const desired = existingItem.quantity + quantity;
        const capped = quantityLimit === null
          ? Math.min(B2B_MAX_QTY_PER_LINE, Math.max(1, desired))
          : Math.min(availableStock, Math.max(1, desired));
        if (capped === existingItem.quantity) return prevItems;
        return prevItems.map(item =>
          item.product.id === product.id
            ? { ...item, quantity: capped }
            : item
        );
      }
      const initialQty = quantityLimit === null
        ? Math.min(B2B_MAX_QTY_PER_LINE, Math.max(1, quantity))
        : Math.min(availableStock, Math.max(1, quantity));
      if (initialQty <= 0) return prevItems;

      trackProductAddedToCart({
        productId: product.id,
        productName: product.name,
        category: product.type ?? 'unknown',
        price: Number(product.price),
        releaseDate: product.releaseDate ?? undefined,
      });

      if (state.isPreorder && product.releaseDate) {
        trackPreorderAddedToCart({
          productId: product.id,
          productName: product.name,
          releaseDate: product.releaseDate,
        });
      }

      return [...prevItems, { product, quantity: initialQty }];
    });
    return true;
  }, [isB2B, mutateB2bCart]);

  const removeFromCart = useCallback((productId: string, variant: B2bProductVariant = 'SEALED') => {
    if (isB2B) {
      // Removal must remain possible even when another line has sold out.
      const next = itemsRef.current.filter((line) => cartLineKey(line) !== b2bLineKey(productId, variant));
      cartRevision.current += 1;
      itemsRef.current = next;
      setItems(next);
      void revalidateB2bCart();
      return;
    }
    setItems(prevItems => {
      const removed = prevItems.find(item => item.product.id === productId);
      if (removed) {
        trackProductRemovedFromCart({
          productId: removed.product.id,
          productName: removed.product.name,
          category: removed.product.type ?? 'unknown',
          price: Number(removed.product.price),
        });
      }
      return prevItems.filter(item => item.product.id !== productId);
    });
  }, [isB2B, revalidateB2bCart]);

  const updateQuantity = useCallback((productId: string, quantity: number, variant: B2bProductVariant = 'SEALED') => {
    if (quantity <= 0) {
      removeFromCart(productId, variant);
      return;
    }
    if (isB2B) {
      void mutateB2bCart((current) => current.map((line) => cartLineKey(line) === b2bLineKey(productId, variant) ? { ...line, quantity } : line));
      return;
    }
    setItems(prevItems =>
      prevItems.map(item => {
        if (item.product.id !== productId) return item;
        const state = getProductInventoryState({
          stock: item.product.stock,
          releaseDate: item.product.releaseDate,
        });
        const stock = Math.max(0, Number(item.product.stock) || 0);
        const quantityLimit = isB2B ? null : getProductQuantityLimit(state);
        const sharedStockUsed = getOtherVariantQuantity(prevItems, item.product.id);
        const availableStock = Math.max(0, stock - sharedStockUsed);
        const capped = quantityLimit === null
          ? Math.min(B2B_MAX_QTY_PER_LINE, quantity)
          : Math.min(availableStock, quantity);
        return { ...item, quantity: capped };
      })
    );
  }, [removeFromCart, isB2B, mutateB2bCart]);

  const updateItemPricing = useCallback((updates: CartPricingUpdate[]) => {
    if (updates.length === 0) return;
    const byId = new Map(updates.map((u) => [u.productId, u]));
    setItems(prevItems =>
      prevItems.map(item => {
        const update = byId.get(item.product.id);
        if (!update) return item;
        return {
          ...item,
          product: {
            ...item.product,
            price: update.price,
            discountPercentage: update.discountPercentage,
          },
        };
      })
    );
  }, []);

  const clearCart = useCallback(() => {
    cartRevision.current += 1;
    itemsRef.current = [];
    setItems([]);
    setError(null);
    // A fresh cart id marks this shopping session as fully closed (e.g. after a
    // successful payment) so a later checkout always starts a brand-new order.
    try {
      const newCartId = generateCartId();
      localStorage.setItem(CART_ID_STORAGE_KEY, newCartId);
      setCartId(newCartId);
    } catch (err) {
      console.error('Failed to reset cart id in localStorage:', err);
    }
  }, []);

  // B2B carts must never inherit items added by a guest or retail customer.
  useEffect(() => {
    if (!isHydrated || b2bLoading || !isB2B) return;
    try {
      if (shouldClearCartForB2BSession(readCartOwner(localStorage), items.length)) clearCart();
      localStorage.setItem(CART_OWNER_STORAGE_KEY, 'b2b');
    } catch (err) {
      console.error('Failed to reconcile cart owner:', err);
    }
  }, [isHydrated, b2bLoading, isB2B, items.length, clearCart]);

  useEffect(() => {
    if (!isHydrated || b2bLoading) return;
    if (!isB2B) {
      if (itemsRef.current.some((line) => line.variant === 'NO_SHRINK') || readCartOwner(localStorage) === 'b2b') clearCart();
      return;
    }
    void revalidateB2bCart();
    const refresh = () => { void revalidateB2bCart(); };
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [isHydrated, b2bLoading, isB2B, clearCart, revalidateB2bCart]);

  // Payments can be confirmed after the customer has left the success page, so the cart is
  // reconciled on the next load. The cart is cleared only if it still holds the cart id that was paid.
  useEffect(() => {
    if (!isHydrated) return;
    const pending = readPendingCheckout();
    if (!pending) return;

    const controller = new AbortController();
    const reconcile = async () => {
      try {
        const response = await fetch(
          `/api/orders/get-by-order-number?orderNumber=${encodeURIComponent(pending.orderNumber)}`,
          { signal: controller.signal }
        );
        if (response.status === 404) {
          localStorage.removeItem(PENDING_CHECKOUT_STORAGE_KEY);
          return;
        }
        if (!response.ok) return;

        const data = (await response.json()) as { paymentStatus: string };
        if (data.paymentStatus === 'PENDING_PAYMENT') return;

        localStorage.removeItem(PENDING_CHECKOUT_STORAGE_KEY);
        if (data.paymentStatus === 'PAID' && localStorage.getItem(CART_ID_STORAGE_KEY) === pending.cartId) {
          clearCart();
        }
      } catch {
        // Network errors or aborts leave the marker in place so the next load retries.
      }
    };
    void reconcile();
    return () => controller.abort();
  }, [isHydrated, clearCart]);

  const value: CartContextType = {
    items,
    totalQuantity,
    totalPrice,
    shippingCost,
    finalPrice,
    cartId,
    isHydrated,
    error,
    isRevalidating,
    revalidateB2bCart,
    addToCart,
    removeFromCart,
    updateQuantity,
    updateItemPricing,
    clearCart,
  };

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart() {
  const context = useContext(CartContext);
  if (context === undefined) {
    throw new Error('useCart must be used within a CartProvider');
  }
  return context;
}
