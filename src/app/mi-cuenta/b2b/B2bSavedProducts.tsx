'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import * as Sentry from '@sentry/nextjs';
import { useB2BSession } from '@/context/B2BSessionContext';
import {
  FavoriteProductCard, FavoriteProductsPanel, RemoveFavoriteButton, SavedProductsSkeleton, StockAlertRow, StockAlertsPanel,
} from '../SavedProductPanels';

interface SavedProduct {
  id: string;
  name: string;
  slug: string;
  imageUrl: string | null;
  price: number | null;
  stock: number;
}

interface SavedProducts {
  favorites: { product: SavedProduct }[];
  alerts: { product: SavedProduct; createdAt: string; status: 'PENDING' | 'SENDING' }[];
}

const endpoint = '/api/b2b/saved-products';
const catalogHref = '/b2b-catalog';
const currencyFormat = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' });

function productHref(product: SavedProduct) {
  return `/b2b/product/${encodeURIComponent(product.slug)}`;
}

export function B2bSavedProducts({ section }: { section: 'favorites' | 'alerts' }) {
  const { customer, isB2B, loading } = useB2BSession();
  const customerId = customer?.id;
  const [saved, setSaved] = useState<{ customerId: string; data: SavedProducts } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const data = saved?.customerId === customerId ? saved?.data : null;

  useEffect(() => {
    if (!isB2B || !customerId) return;
    const controller = new AbortController();
    setError(null);
    async function load(id: string) {
      try {
        const response = await fetch(endpoint, { signal: controller.signal });
        if (!response.ok) throw new Error('No se pudieron cargar los favoritos y las alertas.');
        const data: SavedProducts = await response.json();
        if (!controller.signal.aborted) setSaved({ customerId: id, data });
      } catch (error) {
        if (controller.signal.aborted) return;
        Sentry.captureException(error, { tags: { module: 'b2b_saved_products', action: 'list' } });
        setError('No se pudieron cargar los favoritos y las alertas. Recarga la página para volver a intentarlo.');
      }
    }
    void load(customerId);
    return () => controller.abort();
  }, [customerId, isB2B]);

  async function remove(productId: string, kind?: 'stock-alert') {
    const params = new URLSearchParams({ productId });
    if (kind) params.set('kind', kind);
    setRemoving(kind ? `${productId}:${kind}` : productId);
    setError(null);
    try {
      const response = await fetch(`${endpoint}?${params}`, { method: 'DELETE' });
      if (!response.ok) {
        const { error } = await response.json();
        throw new Error(error ?? 'No se pudo completar la acción.');
      }
      setSaved((current) => {
        if (!current || current.customerId !== customerId) return current;
        const { favorites, alerts } = current.data;
        return {
          ...current,
          data: kind
            ? { favorites, alerts: alerts.filter(({ product }) => product.id !== productId) }
            : { favorites: favorites.filter(({ product }) => product.id !== productId), alerts },
        };
      });
    } catch (error) {
      Sentry.captureException(error, { tags: { module: 'b2b_saved_products', action: 'remove' } });
      setError(error instanceof Error ? error.message : 'No se pudo completar la acción.');
    } finally {
      setRemoving(null);
    }
  }

  if (loading || (isB2B && !data && !error)) return <SavedProductsSkeleton section={section} />;

  if (!isB2B) {
    return (
      <div className="card">
        <h1 className="text-h3 mb-6">Acceso B2B requerido</h1>
        <p className="text-sm text-text-secondary mb-4">Inicia sesión con tu cuenta B2B para ver tus favoritos y alertas.</p>
        <Link href={catalogHref} className="btn btn-primary inline-flex">Volver al catálogo B2B</Link>
      </div>
    );
  }

  if (section === 'favorites') {
    return (
      <FavoriteProductsPanel count={data?.favorites.length ?? 0} catalogHref={catalogHref} error={error}>
        {data?.favorites.map(({ product }) => (
          <FavoriteProductCard
            key={product.id}
            product={product}
            href={productHref(product)}
            price={product.price === null ? null : (
              <div>
                <p className="text-premium-gold font-bold text-lg">Desde {currencyFormat.format(product.price)}</p>
                <p className="text-[10px] text-text-muted">Impuestos no incluidos</p>
              </div>
            )}
          >
            <RemoveFavoriteButton
              productName={product.name}
              disabled={removing !== null}
              onClick={() => void remove(product.id)}
            />
          </FavoriteProductCard>
        ))}
      </FavoriteProductsPanel>
    );
  }

  return (
    <StockAlertsPanel catalogHref={catalogHref} error={error}>
      {data?.alerts.length ? data.alerts.map(({ product, createdAt, status }) => (
        <StockAlertRow
          key={product.id}
          product={product}
          href={productHref(product)}
          createdAt={createdAt}
          removeLabel={status === 'SENDING' ? 'Enviando…' : removing === `${product.id}:stock-alert` ? 'Eliminando…' : 'Eliminar'}
          removeDisabled={removing !== null || status === 'SENDING'}
          onRemove={() => void remove(product.id, 'stock-alert')}
        />
      )) : null}
    </StockAlertsPanel>
  );
}
