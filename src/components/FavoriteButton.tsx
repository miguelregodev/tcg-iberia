'use client';

import { useEffect, useState, useCallback } from 'react';
import { useSession } from 'next-auth/react';
import * as Sentry from '@sentry/nextjs';
import { LoginModal } from './LoginModal';
import { trackFavoriteAdded, trackFavoriteRemoved } from '@/lib/analytics/events';

interface FavoriteButtonProps {
  productId: string;
  productName: string;
  productCategory?: string;
  productPrice?: number;
  storefront?: 'b2b';
  /** Extra classes applied to the outer wrapper */
  className?: string;
}

export function FavoriteButton({
  productId,
  productName,
  productCategory,
  productPrice,
  storefront,
  className = '',
}: FavoriteButtonProps) {
  const { data: session, status } = useSession();
  const isB2B = storefront === 'b2b';
  const isAuthenticated = isB2B || !!session?.user;
  const sessionLoading = !isB2B && status === 'loading';
  const endpoint = isB2B ? '/api/b2b/saved-products' : '/api/user/favorites';
  const [isFavorited, setIsFavorited] = useState(false);
  const [loading, setLoading] = useState(true);
  const [isLoginOpen, setIsLoginOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [burst, setBurst] = useState(false);

  const triggerBurst = () => {
    setBurst(true);
    setTimeout(() => setBurst(false), 600);
  };

  const showToast = useCallback((message: string) => {
    setToast(message);
    setTimeout(() => setToast(null), 2500);
  }, []);

  // Load favorite status once the session is known
  useEffect(() => {
    if (sessionLoading) return;
    if (!isAuthenticated) {
      setIsFavorited(false);
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    setLoading(true);
    const load = async () => {
      try {
        const res = await fetch(`${endpoint}?productId=${encodeURIComponent(productId)}`, { signal: controller.signal });
        if (!res.ok) throw new Error('Failed to load favorite status');
        const json = await res.json();
        if (!controller.signal.aborted) setIsFavorited(json.isFavorited ?? false);
      } catch (err) {
        if (controller.signal.aborted) return;
        Sentry.captureException(err, {
          tags: { module: 'FavoriteButton', productId },
        });
        showToast('No se pudieron cargar los favoritos.');
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    };

    void load();
    return () => controller.abort();
  }, [endpoint, isAuthenticated, session?.user?.id, sessionLoading, productId, showToast]);

  const handleToggle = async () => {
    // Not authenticated — prompt login
    if (!isAuthenticated) {
      setIsLoginOpen(true);
      return;
    }

    // Optimistic update
    const wasAlreadyFavorited = isFavorited;
    setLoading(true);
    setIsFavorited(!wasAlreadyFavorited);
    triggerBurst();

    const analyticsPayload = {
      productId,
      productName,
      category: productCategory,
      price: productPrice,
    };

    try {
      if (wasAlreadyFavorited) {
        const res = await fetch(`${endpoint}?productId=${encodeURIComponent(productId)}`, {
          method: 'DELETE',
        });
        if (!res.ok) throw new Error('Failed to remove favorite');
        trackFavoriteRemoved(analyticsPayload);
        showToast('Eliminado de favoritos');
      } else {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ productId }),
        });
        if (!res.ok) throw new Error('Failed to add favorite');
        trackFavoriteAdded(analyticsPayload);
        showToast('Añadido a favoritos ❤️');
      }
    } catch (err) {
      // Revert optimistic update on error
      setIsFavorited(wasAlreadyFavorited);
      showToast('Ha ocurrido un error. Inténtalo de nuevo.');
      Sentry.captureException(err, {
        tags: { module: 'FavoriteButton', action: wasAlreadyFavorited ? 'remove' : 'add', productId },
      });
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <div className={`relative ${className}`}>
        <button
          type="button"
          onClick={handleToggle}
          disabled={loading}
          aria-label={isFavorited ? 'Eliminar de favoritos' : 'Añadir a favoritos'}
          aria-pressed={isFavorited}
          title={
            !isAuthenticated
              ? 'Inicia sesión para guardar favoritos'
              : isFavorited
              ? 'Eliminar de favoritos'
              : 'Añadir a favoritos'
          }
          className={`
            relative flex items-center justify-center
            w-full h-full rounded-xl border-2
            transition-all duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-premium-gold
            disabled:opacity-50 disabled:cursor-not-allowed
            ${
              isFavorited
                ? 'border-premium-gold/60 bg-premium-gold/10 hover:bg-premium-gold/20'
                : 'border-dark-border bg-dark-surface hover:border-premium-gold/50 hover:bg-dark-surfaceHover'
            }
          `}
        >
          {/* Burst ring animation on click */}
          {burst && (
            <span
              aria-hidden="true"
              className="absolute inset-0 rounded-xl border-2 border-premium-gold animate-ping opacity-60 pointer-events-none"
            />
          )}

          {/* Particle dots — appear on add */}
          {burst && isFavorited && (
            <span aria-hidden="true" className="absolute inset-0 pointer-events-none">
              {[...Array(6)].map((_, i) => (
                <span
                  key={i}
                  className="absolute w-1.5 h-1.5 rounded-full bg-premium-gold"
                  style={{
                    top: '50%',
                    left: '50%',
                    transform: `translate(-50%, -50%) rotate(${i * 60}deg) translateY(-18px)`,
                    opacity: 0,
                    animation: 'favoriteParticle 0.5s ease-out forwards',
                    animationDelay: `${i * 30}ms`,
                  }}
                />
              ))}
            </span>
          )}

          <img
            src={isFavorited ? '/images/favorite.png' : '/images/no-favorite.png'}
            alt=""
            aria-hidden="true"
            className={`w-6 h-6 transition-transform duration-300 ${!isFavorited ? 'icon-invert opacity-80' : ''} ${
              burst && isFavorited ? 'scale-125' : isFavorited ? 'scale-110' : 'scale-100'
            }`}
          />
        </button>

        {/* Toast notification */}
        {toast && (
          <div
            role="status"
            aria-live="polite"
            className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 whitespace-nowrap px-3 py-2 bg-dark-surface border border-dark-border text-text-primary text-xs rounded-lg shadow-elevated z-10 animate-fadeIn"
          >
            {toast}
          </div>
        )}
      </div>

      {/* Login modal — shown when unauthenticated user tries to favorite */}
      {!isB2B && <LoginModal isOpen={isLoginOpen} onClose={() => setIsLoginOpen(false)} />}
    </>
  );
}
