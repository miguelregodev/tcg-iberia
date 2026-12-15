'use client';

import { useEffect, useState } from 'react';
import * as Sentry from '@sentry/nextjs';
import { trackFavoriteRemoved } from '@/lib/analytics/events';
import { useCart } from '@/context/CartContext';
import { ProductPriceDisplay } from '@/components/ProductPriceDisplay';
import type { Product } from '@/types';
import { FavoriteProductCard, FavoriteProductsPanel, RemoveFavoriteButton, SavedProductsSkeleton } from '../SavedProductPanels';

interface FavoriteProduct {
  id: string;
  name: string;
  slug: string;
  price: number;
  discountPercentage: number | null;
  liveOpeningPrice: number | null;
  imageUrl: string | null;
  stock: number;
  type: string | null;
  visible: boolean;
  weightGrams: number | null;
  lengthCm: number | null;
  widthCm: number | null;
  heightCm: number | null;
}

interface Favorite {
  id: string;
  product: FavoriteProduct;
}

export default function FavoritosPage() {
  const [favorites, setFavorites] = useState<Favorite[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [addedToCart, setAddedToCart] = useState<string | null>(null);
  const { addToCart, items } = useCart();

  const handleAddToCart = (product: FavoriteProduct) => {
    const cartProduct: Product = {
      id: product.id,
      name: product.name,
      slug: product.slug,
      description: '',
      price: Number(product.price),
      discountPercentage: product.discountPercentage ? Number(product.discountPercentage) : null,
      notes: null,
      type: product.type,
      releaseDate: null,
      stock: product.stock,
      imageUrl: product.imageUrl,
      language: 'SPANISH',
      priority: 0,
      visible: product.visible,
      available: product.stock > 0,
      canPurchase: product.stock > 0,
      isPreorder: false,
      inventoryStatus: product.stock === 0 ? 'out_of_stock' : product.stock <= 5 ? 'low_stock' : 'available',
      liveOpeningPrice: product.liveOpeningPrice,
      b2bPrice: null,
      weightGrams: product.weightGrams,
      lengthCm: product.lengthCm,
      widthCm: product.widthCm,
      heightCm: product.heightCm,
      createdAt: '',
      updatedAt: '',
    };
    addToCart(cartProduct, 1);
    setAddedToCart(product.id);
    setTimeout(() => setAddedToCart(null), 1500);
  };

  useEffect(() => {
    const fetchFavorites = async () => {
      try {
        const res = await fetch('/api/user/favorites');
        if (!res.ok) throw new Error('Failed to load favorites');
        const json = await res.json();
        // Prisma Decimals are serialized as strings; normalize to numbers.
        const toNum = (v: unknown) => (v == null ? null : Number(v));
        setFavorites(
          ((json.data ?? []) as Favorite[]).map((fav) => ({
            ...fav,
            product: {
              ...fav.product,
              price: Number(fav.product.price),
              discountPercentage: toNum(fav.product.discountPercentage),
              liveOpeningPrice: toNum(fav.product.liveOpeningPrice),
            },
          })),
        );
      } catch (err) {
        Sentry.captureException(err, { tags: { module: 'mi-cuenta', section: 'favoritos' } });
        setError('No se pudieron cargar tus favoritos.');
      } finally {
        setLoading(false);
      }
    };

    fetchFavorites();
  }, []);

  const handleRemoveFavorite = async (product: FavoriteProduct) => {
    setRemoving(product.id);
    try {
      const res = await fetch(`/api/user/favorites?productId=${encodeURIComponent(product.id)}`, {
        method: 'DELETE',
      });
      if (!res.ok) throw new Error('Failed to remove favorite');
      setFavorites((prev) => prev.filter((fav) => fav.product.id !== product.id));
      trackFavoriteRemoved({
        productId: product.id,
        productName: product.name,
        category: product.type ?? undefined,
        price: Number(product.price),
      });
    } catch (err) {
      Sentry.captureException(err, { tags: { module: 'mi-cuenta', action: 'remove_favorite' } });
    } finally {
      setRemoving(null);
    }
  };

  if (loading) {
    return <SavedProductsSkeleton section="favorites" />;
  }

  return (
    <FavoriteProductsPanel count={favorites.length} catalogHref="/booster-boxes" error={error}>
      {favorites.map(({ id, product }) => {
        // Sellado and Apertura en Directo (`_live`) lines share one stock pool.
        const inCartQuantity = items
          .filter((i) => i.product.id === product.id || i.product.id === `${product.id}_live`)
          .reduce((sum, i) => sum + i.quantity, 0);
        const outOfStock = product.stock === 0;
        const stockExhaustedInCart = !outOfStock && inCartQuantity >= product.stock;

        return (
          <FavoriteProductCard
            key={id}
            product={product}
            href={`/product/${product.slug}`}
            discountPercentage={product.discountPercentage}
            price={
              <ProductPriceDisplay
                productId={product.id}
                publicPrice={Number(product.price)}
                discountPercentage={product.discountPercentage}
                liveOpeningPrice={product.liveOpeningPrice}
                priceClassName="text-premium-gold font-bold text-lg"
              />
            }
          >
            <button
              onClick={() => handleAddToCart(product)}
              disabled={outOfStock || stockExhaustedInCart}
              aria-label={`Añadir ${product.name} al carrito`}
              title={outOfStock ? 'Agotado' : stockExhaustedInCart ? 'Ya tienes todo el stock disponible en el carrito' : 'Añadir al carrito'}
              className="p-2 rounded-lg transition-colors disabled:opacity-40 disabled:cursor-not-allowed text-text-muted hover:text-premium-gold hover:bg-dark-surfaceHover"
            >
              {addedToCart === product.id ? (
                <svg viewBox="0 0 24 24" className="w-5 h-5 text-success" fill="none" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" />
                </svg>
              ) : (
                <img src="/images/add-to-cart.png" alt="Añadir al carrito" className="w-5 h-5 icon-invert opacity-70" />
              )}
            </button>
            <RemoveFavoriteButton
              productName={product.name}
              disabled={removing === product.id}
              onClick={() => void handleRemoveFavorite(product)}
            />
          </FavoriteProductCard>
        );
      })}
    </FavoriteProductsPanel>
  );
}
