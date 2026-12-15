import Link from 'next/link';
import type { ReactNode } from 'react';
import { LOW_STOCK_THRESHOLD } from '@/lib/products/state';

interface PanelProps {
  catalogHref: string;
  error?: string | null;
  children?: ReactNode;
}

interface ProductPreview {
  name: string;
  imageUrl: string | null;
  stock: number;
}

const alertDateFormat = new Intl.DateTimeFormat('es-ES', { year: 'numeric', month: 'long', day: 'numeric' });

export function SavedProductsSkeleton({ section }: { section: 'favorites' | 'alerts' }) {
  return (
    <div className="card" role="status" aria-label="Cargando">
      <div className="animate-pulse space-y-4" aria-hidden="true">
        {Array.from({ length: 3 }, (_, i) => (
          <div key={i} className={`${section === 'favorites' ? 'h-28' : 'h-24'} bg-dark-surfaceHover rounded-xl`} />
        ))}
      </div>
    </div>
  );
}

function SavedProductsError({ children }: { children: string }) {
  return (
    <div role="alert" className="mb-5 px-4 py-3 bg-danger-bg border border-danger/30 text-danger rounded-lg text-sm">
      {children}
    </div>
  );
}

export function FavoriteProductsPanel({ count, catalogHref, error, children }: PanelProps & { count: number }) {
  return (
    <div className="card">
      <h1 className="text-h3 mb-6">Mis Favoritos</h1>
      {error && <SavedProductsError>{error}</SavedProductsError>}
      {count > 0 ? (
        <>
          <p className="text-sm text-text-secondary mb-5">
            {count} {count === 1 ? 'producto guardado' : 'productos guardados'}
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">{children}</div>
        </>
      ) : !error && (
        <div className="text-center py-16">
          <div className="text-6xl mb-5 select-none" aria-hidden="true">
            <svg viewBox="0 0 24 24" className="w-16 h-16 mx-auto text-text-muted" fill="none" stroke="currentColor" strokeWidth={1.5}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M21 8.25c0-2.485-2.099-4.5-4.688-4.5-1.935 0-3.597 1.126-4.312 2.733-.715-1.607-2.377-2.733-4.313-2.733C5.1 3.75 3 5.765 3 8.25c0 7.22 9 12 9 12s9-4.78 9-12Z" />
            </svg>
          </div>
          <p className="text-lg font-semibold text-text-primary mb-2">No tienes productos favoritos todavía.</p>
          <p className="text-sm text-text-secondary mb-6">Guarda los productos que te gusten para encontrarlos fácilmente.</p>
          <Link href={catalogHref} className="btn btn-primary inline-flex items-center gap-2">Explorar productos</Link>
        </div>
      )}
    </div>
  );
}

function StockBadge({ stock }: { stock: number }) {
  const { label, color } = stock === 0
    ? { label: 'Agotado', color: 'bg-dark-surfaceHover text-text-secondary' }
    : stock <= LOW_STOCK_THRESHOLD
      ? { label: 'Últimas unidades', color: 'bg-warning-bg text-warning' }
      : { label: 'Disponible', color: 'bg-success-bg text-success' };

  return <span className={`inline-block px-2 py-0.5 rounded-full text-xs font-medium ${color}`}>{label}</span>;
}

interface FavoriteProductCardProps {
  product: ProductPreview;
  href: string;
  price: ReactNode;
  discountPercentage?: number | null;
  children: ReactNode;
}

export function FavoriteProductCard({ product, href, price, discountPercentage, children }: FavoriteProductCardProps) {
  return (
    <div className="group border border-dark-border rounded-xl overflow-hidden hover:border-premium-gold/30 hover:shadow-elevated transition-all">
      <Link href={href} className="block" aria-label={product.name}>
        <div className="relative bg-dark-bgSecondary h-40 overflow-hidden">
          {product.imageUrl ? (
            <img src={product.imageUrl} alt="" className="w-full h-full object-contain p-4 group-hover:scale-105 transition-transform duration-300" />
          ) : (
            <div className="w-full h-full flex items-center justify-center text-text-muted">
              <svg viewBox="0 0 24 24" className="w-12 h-12" fill="none" stroke="currentColor" strokeWidth={1} aria-hidden="true">
                <rect width="18" height="18" x="3" y="3" rx="2" />
                <path d="m3 15 5-5 4 4 3-3 5 5" />
              </svg>
            </div>
          )}
          {discountPercentage ? (
            <div className="absolute top-2 right-2 bg-premium-gold text-dark-bg text-xs font-bold px-2 py-0.5 rounded-full">
              -{Math.round(discountPercentage)}%
            </div>
          ) : null}
        </div>
      </Link>
      <div className="p-4">
        <Link href={href} className="block mb-2">
          <p className="font-semibold text-text-primary leading-snug group-hover:text-premium-gold transition-colors line-clamp-2">
            {product.name}
          </p>
        </Link>
        <div className="flex items-center justify-between gap-2 mb-3">
          {price}
          <StockBadge stock={product.stock} />
        </div>
        <div className="flex items-center gap-2">
          <Link href={href} className="flex-1 text-center btn btn-primary text-sm py-2">Ver producto</Link>
          {children}
        </div>
      </div>
    </div>
  );
}

export function RemoveFavoriteButton({ productName, disabled, onClick }: {
  productName: string;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={`Eliminar ${productName} de favoritos`}
      className="p-2 text-text-muted hover:opacity-75 rounded-lg transition-opacity disabled:opacity-40"
    >
      <img src="/images/favorite.png" alt="" className="w-5 h-5 icon-invert opacity-70" />
    </button>
  );
}

export function StockAlertsPanel({ catalogHref, error, children, toast }: PanelProps & { toast?: string | null }) {
  return (
    <div className="card relative">
      <h1 className="text-h3 mb-6">Alertas de Stock</h1>
      {error && <SavedProductsError>{error}</SavedProductsError>}
      {children ? (
        <div className="space-y-4">{children}</div>
      ) : !error && (
        <div className="text-center py-14">
          <p className="text-4xl mb-3" aria-hidden="true">🔔</p>
          <p className="text-text-primary font-semibold mb-1">No tienes alertas activas.</p>
          <p className="text-sm text-text-secondary mb-6">Cuando un producto esté agotado, podrás activar una alerta desde su ficha.</p>
          <Link href={catalogHref} className="btn btn-primary inline-flex">Explorar productos</Link>
        </div>
      )}
      {toast && (
        <div role="status" className="absolute bottom-4 right-4 px-3 py-2 bg-dark-surface border border-dark-border text-text-primary text-xs rounded-lg shadow-elevated animate-fadeIn">
          {toast}
        </div>
      )}
    </div>
  );
}

interface StockAlertRowProps {
  product: ProductPreview;
  href: string;
  createdAt: string;
  removeLabel: string;
  removeDisabled: boolean;
  onRemove: () => void;
}

export function StockAlertRow({ product, href, createdAt, removeLabel, removeDisabled, onRemove }: StockAlertRowProps) {
  return (
    <div className="border border-dark-border rounded-xl p-4 flex items-center gap-4">
      {product.imageUrl ? (
        <img src={product.imageUrl} alt="" className="w-16 h-16 object-cover rounded-lg flex-shrink-0" />
      ) : (
        <div aria-hidden="true" className="w-16 h-16 rounded-lg bg-dark-bgSecondary flex items-center justify-center text-text-muted flex-shrink-0">📦</div>
      )}
      <div className="flex-1 min-w-0">
        <Link href={href} className="font-semibold text-text-primary hover:text-premium-gold transition-colors line-clamp-1">
          {product.name}
        </Link>
        <p className="text-xs text-text-secondary mt-1">Creada el {alertDateFormat.format(new Date(createdAt))}</p>
        <p className="text-sm mt-1">
          {product.stock > 0
            ? <span className="text-success font-medium">Ya hay stock disponible</span>
            : <span className="text-warning font-medium">Agotado</span>}
        </p>
      </div>
      <button
        type="button"
        onClick={onRemove}
        disabled={removeDisabled}
        aria-label={`${removeLabel} — ${product.name}`}
        className="px-3 py-2 text-xs font-medium text-text-secondary hover:text-premium-gold hover:bg-dark-surfaceHover rounded-lg transition-colors disabled:opacity-50"
      >
        {removeLabel}
      </button>
    </div>
  );
}
