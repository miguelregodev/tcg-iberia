'use client';

import { useState } from 'react';
import { useSession } from 'next-auth/react';
import * as Sentry from '@sentry/nextjs';
import { StockAlertModal } from './StockAlertModal';
import { trackStockAlertCreated } from '@/lib/analytics/events';

type StockAlertButtonProps = {
  productId: string;
  productName: string;
  productCategory?: string;
  productPrice?: number;
  storefront?: 'b2b';
  className?: string;
};

function getEmailDomain(email?: string): string | undefined {
  if (!email) return undefined;
  const parts = email.split('@');
  return parts.length === 2 ? parts[1].toLowerCase() : undefined;
}

export function StockAlertButton({
  productId,
  productName,
  productCategory,
  productPrice,
  storefront,
  className = '',
}: StockAlertButtonProps) {
  const { data: session } = useSession();
  const isB2B = storefront === 'b2b';

  const [submitting, setSubmitting] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [alreadySubscribed, setAlreadySubscribed] = useState(false);

  const showToast = (message: string) => {
    setToast(message);
    setTimeout(() => setToast(null), 3000);
  };

  const sendSubscription = async (email?: string) => {
    setSubmitting(true);
    try {
      const res = await fetch(isB2B ? '/api/b2b/saved-products' : '/api/stock-alerts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productId,
          ...(isB2B ? { kind: 'stock-alert' } : {}),
          ...(email ? { email } : {}),
        }),
      });

      const json = await res.json();

      if (!res.ok) {
        throw new Error(json.error ?? 'No se pudo crear la alerta.');
      }

      if (json.alreadyExists) {
        setAlreadySubscribed(true);
        showToast('Ya tienes una alerta activa para este producto.');
        return true;
      }

      setAlreadySubscribed(true);
      showToast('Te avisaremos cuando este producto vuelva a estar disponible.');

      trackStockAlertCreated({
        productId,
        productName,
        category: productCategory,
        price: productPrice,
        emailDomain: getEmailDomain(email ?? session?.user?.email ?? undefined),
      });
      return true;
    } catch (error) {
      Sentry.captureException(error, {
        tags: { module: 'StockAlertButton', action: 'create_alert' },
        extra: { productId },
      });

      showToast(error instanceof Error ? error.message : 'Ha ocurrido un error. Inténtalo de nuevo.');
      return false;
    } finally {
      setSubmitting(false);
    }
  };

  const handleClick = async () => {
    if (alreadySubscribed) {
      showToast('Ya tienes una alerta activa para este producto.');
      return;
    }

    if (isB2B || session?.user?.email) {
      await sendSubscription();
      return;
    }

    setModalOpen(true);
  };

  const handleGuestSubmit = async (email: string) => {
    if (await sendSubscription(email)) setModalOpen(false);
  };

  return (
    <>
      <div className={`relative ${className}`}>
        <button
          type="button"
          onClick={handleClick}
          disabled={submitting || alreadySubscribed}
          className={`btn w-full text-center font-bold py-4 text-lg transition-all ${
            alreadySubscribed
              ? 'bg-success text-dark-bg cursor-default'
              : 'bg-dark-surfaceHover border border-dark-borderStrong text-text-primary hover:border-premium-gold/50'
          }`}
        >
          {submitting
            ? 'Guardando...'
            : alreadySubscribed
            ? 'Te avisaremos'
            : 'Notifícame'}
        </button>

        {toast && (
          <div
            role="status"
            aria-live="polite"
            className="absolute top-full left-1/2 -translate-x-1/2 mt-2 whitespace-nowrap px-3 py-2 bg-dark-surface border border-dark-border text-text-primary text-xs rounded-lg shadow-elevated z-10 animate-fadeIn"
          >
            {toast}
          </div>
        )}
      </div>

      {!isB2B && <StockAlertModal
        isOpen={modalOpen}
        loading={submitting}
        onClose={() => setModalOpen(false)}
        onSubmit={handleGuestSubmit}
      />}
    </>
  );
}
