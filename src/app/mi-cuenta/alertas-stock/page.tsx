'use client';

import { useEffect, useState } from 'react';
import * as Sentry from '@sentry/nextjs';
import { trackStockAlertRemoved } from '@/lib/analytics/events';
import { SavedProductsSkeleton, StockAlertRow, StockAlertsPanel } from '../SavedProductPanels';

interface StockAlert {
  id: string;
  email: string;
  createdAt: string;
  product: {
    id: string;
    name: string;
    slug: string;
    imageUrl: string | null;
    price: number;
    discountPercentage: number | null;
    stock: number;
    visible: boolean;
  };
}

function emailDomain(email: string): string | undefined {
  const parts = email.split('@');
  return parts.length === 2 ? parts[1].toLowerCase() : undefined;
}

export default function AlertasStockPage() {
  const [alerts, setAlerts] = useState<StockAlert[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    const run = async () => {
      try {
        const res = await fetch('/api/user/stock-alerts');
        if (!res.ok) throw new Error('No se pudieron cargar las alertas de stock.');
        const json = await res.json();
        setAlerts(json.data ?? []);
      } catch (err) {
        Sentry.captureException(err, {
          tags: { module: 'mi-cuenta', section: 'alertas-stock' },
        });
        setError('No se pudieron cargar tus alertas de stock.');
      } finally {
        setLoading(false);
      }
    };

    run();
  }, []);

  const showToast = (message: string) => {
    setToast(message);
    setTimeout(() => setToast(null), 2500);
  };

  const handleRemove = async (alert: StockAlert) => {
    setRemovingId(alert.id);
    try {
      const res = await fetch(`/api/user/stock-alerts?id=${encodeURIComponent(alert.id)}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        const json = await res.json();
        throw new Error(json.error ?? 'No se pudo eliminar la alerta.');
      }

      setAlerts((prev) => prev.filter((it) => it.id !== alert.id));
      trackStockAlertRemoved({
        productId: alert.product.id,
        productName: alert.product.name,
        price: Number(alert.product.price),
        emailDomain: emailDomain(alert.email),
      });
      showToast('Alerta eliminada correctamente.');
    } catch (err) {
      Sentry.captureException(err, {
        tags: { module: 'mi-cuenta', action: 'remove-stock-alert' },
        extra: { alertId: alert.id },
      });
      showToast(err instanceof Error ? err.message : 'No se pudo eliminar la alerta.');
    } finally {
      setRemovingId(null);
    }
  };

  if (loading) {
    return <SavedProductsSkeleton section="alerts" />;
  }

  return (
    <StockAlertsPanel catalogHref="/booster-boxes" error={error} toast={toast}>
      {alerts.length > 0 ? alerts.map((alert) => (
        <StockAlertRow
          key={alert.id}
          product={alert.product}
          href={`/product/${alert.product.slug}`}
          createdAt={alert.createdAt}
          removeLabel={removingId === alert.id ? 'Eliminando...' : 'Eliminar'}
          removeDisabled={removingId === alert.id}
          onRemove={() => void handleRemove(alert)}
        />
      )) : null}
    </StockAlertsPanel>
  );
}
