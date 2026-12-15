'use client';

import React, { memo } from 'react';
import { Product } from '@/types';
import { ProductCard } from './ProductCard';
import { ProductCardB2B } from './ProductCardB2B';
import { PRODUCTS_PER_BATCH } from '@/hooks/useInfiniteReveal';
import { availableB2bVariants, lowestB2bPrice, type B2bVariantProduct } from '@/lib/b2b/variants';

interface ProductGridInfiniteProps {
  /** Full filtered product array — this component slices it internally. */
  products: Product[];
  /** Number of items to render right now (managed by useInfiniteReveal). */
  visibleCount: number;
  /** Attach to the sentinel div that triggers the next batch. */
  sentinelRef: (node: HTMLDivElement | null) => void;
  /** Whether there are more items beyond the current visibleCount. */
  hasMore: boolean;
  /** Show the language flag badge on each card. Defaults to true. */
  showLanguageFlag?: boolean;
  showAddToCart?: boolean;
  wholesalePrices?: ReadonlyMap<string, B2bVariantProduct>;
  /** Called when a product link is clicked, before navigating away. */
  onNavigateAway?: () => void;
}

/**
 * Wraps a single ProductCard with the entrance animation.
 * Memoised so React never re-renders already-mounted cards when new batches
 * are appended — only genuinely new DOM nodes animate in.
 */
const AnimatedCard = memo(function AnimatedCard({
  product,
  animationDelay,
  showLanguageFlag,
  showAddToCart,
  wholesale,
  wholesalePrice,
}: {
  product: Product;
  animationDelay: number;
  showLanguageFlag: boolean;
  showAddToCart: boolean;
  wholesale: boolean;
  wholesalePrice?: B2bVariantProduct;
}) {
  return (
    <div className="product-reveal" style={{ animationDelay: `${animationDelay}ms` }}>
      {wholesale ? (
        <ProductCardB2B product={product} b2bPrice={lowestB2bPrice(wholesalePrice)}
          isPurchasable={availableB2bVariants(wholesalePrice).length > 0} />
      ) : (
        <ProductCard product={product} showLanguageFlag={showLanguageFlag} showAddToCart={showAddToCart} />
      )}
    </div>
  );
});

/**
 * Renders a responsive product grid with progressive reveal and entrance
 * animations. Pairs with `useInfiniteReveal` for scroll-driven batching.
 *
 * All products are already in memory — no extra API calls are made.
 */
export const ProductGridInfinite = memo(function ProductGridInfinite({
  products,
  visibleCount,
  sentinelRef,
  hasMore,
  showLanguageFlag = true,
  showAddToCart = false,
  wholesalePrices,
  onNavigateAway,
}: ProductGridInfiniteProps) {
  const visible = products.slice(0, visibleCount);

  return (
    <>
      <div
        className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3 md:gap-6"
        onClickCapture={(event) => {
          if ((event.target as HTMLElement).closest('a')) onNavigateAway?.();
        }}
      >
        {visible.map((product, index) => {
          // Stagger delay within each batch: 0 → 60 → 120 … → max 600 ms.
          const delay = Math.min((index % PRODUCTS_PER_BATCH) * 60, 600);
          return (
            <AnimatedCard key={product.id} product={product} animationDelay={delay} showLanguageFlag={showLanguageFlag}
              showAddToCart={showAddToCart} wholesale={!!wholesalePrices} wholesalePrice={wholesalePrices?.get(product.id)} />
          );
        })}
      </div>

      {/* Sentinel: IntersectionObserver watches this element to trigger the next batch */}
      {hasMore && (
        <div
          ref={sentinelRef}
          aria-hidden="true"
          className="flex justify-center pt-8 pb-2"
        >
          <span className="inline-flex gap-1.5">
            {[0, 1, 2].map((i) => (
              <span
                key={i}
                className="w-2 h-2 rounded-full bg-premium-gold animate-bounce"
                style={{ animationDelay: `${i * 150}ms` }}
              />
            ))}
          </span>
        </div>
      )}
    </>
  );
});
