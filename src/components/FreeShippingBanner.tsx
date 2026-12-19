'use client';

import { useCart } from '@/context/CartContext';
import { useB2BSession } from '@/context/B2BSessionContext';
import { FreeShippingProgress } from './FreeShippingProgress';
import { getFreeShippingState } from '@/lib/shipping/free-shipping';
import { useMemo } from 'react';

export function FreeShippingBanner() {
  const { totalPrice } = useCart();
  const { isB2B } = useB2BSession();
  const freeShippingState = useMemo(() => getFreeShippingState(totalPrice), [totalPrice]);

  if (isB2B) return null;

  return (
    <div className="bg-dark-bgSecondary border-b border-dark-border sticky top-[60px] z-40">
      <div className="container-custom px-4 py-3">
        <FreeShippingProgress
          state={freeShippingState}
          context="cart"
          className="!bg-transparent !border-0 !p-0"
        />
      </div>
    </div>
  );
}
