'use client';

import React, { useEffect, useState } from 'react';
import { useSession } from 'next-auth/react';
import { useB2BSession } from '@/context/B2BSessionContext';
import { formatLoyaltyPoints } from '@/lib/loyalty/presentation';
import type { PointsEstimate, ProductPointsEstimate } from '@/lib/loyalty/product-points';

type SessionStatus = 'loading' | 'authenticated' | 'unauthenticated';

export type LoyaltyBadgeState =
  | { kind: 'hidden' }
  | { kind: 'loading' }
  | { kind: 'ready'; estimate: ProductPointsEstimate };

/**
 * Never shows a value that could be wrong for the viewer: nothing for B2B,
 * a placeholder until the session and the personalized tier are known.
 * `personal` is undefined while loading and null when unavailable.
 */
export function resolveLoyaltyBadgeState(input: {
  defaultEstimate: ProductPointsEstimate | null;
  sessionStatus: SessionStatus;
  isB2B: boolean;
  b2bLoading: boolean;
  personal: ProductPointsEstimate | null | undefined;
}): LoyaltyBadgeState {
  if (!input.defaultEstimate) return { kind: 'hidden' };
  if (input.b2bLoading || input.sessionStatus === 'loading') return { kind: 'loading' };
  if (input.isB2B) return { kind: 'hidden' };
  if (input.sessionStatus === 'unauthenticated') return { kind: 'ready', estimate: input.defaultEstimate };
  if (input.personal === undefined) return { kind: 'loading' };
  if (input.personal === null) return { kind: 'hidden' };
  return { kind: 'ready', estimate: input.personal };
}

export function selectVariantEstimate(estimate: ProductPointsEstimate, variant: 'sealed' | 'live'): PointsEstimate {
  return variant === 'live' && estimate.live ? estimate.live : estimate.sealed;
}

const euroFormatter = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' });

function GiftIcon() {
  return (
    <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M20 12v8a1 1 0 01-1 1H5a1 1 0 01-1-1v-8m16 0H4m16 0a1 1 0 001-1V9a1 1 0 00-1-1H4a1 1 0 00-1 1v2a1 1 0 001 1m8-4v13m0-13H8.5a2.5 2.5 0 110-5C11 3 12 8 12 8zm0 0h3.5a2.5 2.5 0 100-5C13 3 12 8 12 8z" />
    </svg>
  );
}

export function LoyaltyPointsLabel({
  estimate,
  variant,
}: {
  estimate: ProductPointsEstimate;
  variant: 'sealed' | 'live';
}) {
  const { points, value } = selectVariantEstimate(estimate, variant);
  if (points <= 0) return null;
  const pointsText = `${formatLoyaltyPoints(String(points))} ${points === 1 ? 'punto' : 'puntos'}`;

  return (
    <div
      data-testid="loyalty-points-label"
      className="flex items-center gap-3 rounded-xl border border-premium-gold/30 bg-gradient-to-r from-premium-gold/15 via-premium-gold/5 to-transparent px-4 py-3"
    >
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-premium-gold/20 text-premium-gold">
        <GiftIcon />
      </span>
      <p className="min-w-0 text-sm leading-snug text-text-primary">
        Ganarás <strong className="font-bold text-premium-gold">{pointsText}</strong>{' '}
        (<strong className="font-semibold">{euroFormatter.format(Number(value))}</strong>) al comprar este producto
        {estimate.personalized && (
          <span className="mt-0.5 block text-xs text-text-secondary">Nivel {estimate.tierName}</span>
        )}
      </p>
    </div>
  );
}

interface Props {
  productId: string;
  variant: 'sealed' | 'live';
  /** Lowest-tier estimate rendered with the (shared, cacheable) product page. */
  defaultEstimate: ProductPointsEstimate | null;
}

export function LoyaltyPointsBadge({ productId, variant, defaultEstimate }: Props) {
  const { data: session, status } = useSession();
  const { isB2B, loading: b2bLoading } = useB2BSession();
  const userId = session?.user?.id ?? null;
  const [personal, setPersonal] = useState<{ key: string; estimate: ProductPointsEstimate | null } | null>(null);

  const key = `${userId}:${productId}`;
  const shouldFetch = !!defaultEstimate && status === 'authenticated' && !!userId && !b2bLoading && !isB2B;

  useEffect(() => {
    if (!shouldFetch) return;
    const controller = new AbortController();
    fetch(`/api/user/loyalty/product-points?productId=${encodeURIComponent(productId)}`, {
      cache: 'no-store',
      signal: controller.signal,
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { estimate?: ProductPointsEstimate } | null) => {
        setPersonal({ key, estimate: data?.estimate ?? null });
      })
      .catch(() => {
        if (!controller.signal.aborted) setPersonal({ key, estimate: null });
      });
    return () => controller.abort();
  }, [shouldFetch, productId, key]);

  const state = resolveLoyaltyBadgeState({
    defaultEstimate,
    sessionStatus: status,
    isB2B,
    b2bLoading,
    personal: personal?.key === key ? personal.estimate : undefined,
  });

  if (state.kind === 'hidden') return null;
  if (state.kind === 'ready' && selectVariantEstimate(state.estimate, variant).points <= 0) return null;
  return (
    <div className="mt-3 mb-6" aria-live="polite">
      {state.kind === 'loading' ? (
        <div className="h-[3.75rem] rounded-xl border border-premium-gold/20 bg-premium-gold/5 animate-pulse" aria-hidden="true" />
      ) : (
        <LoyaltyPointsLabel estimate={state.estimate} variant={variant} />
      )}
    </div>
  );
}
