'use client';

import Image from 'next/image';
import Link from 'next/link';
import { Product } from '@/types';
import { formatReleaseDate, getProductInventoryState } from '@/lib/products/state';

interface Props {
  product: Product;
  /** Lowest purchasable B2B variant price, excluding VAT. */
  b2bPrice: number | null;
  /** True when at least one variant has a price and stock. */
  isPurchasable: boolean;
}

function getLanguageFlag(language: string): { path: string; name: string } {
  const flags: Record<string, { path: string; name: string }> = {
    ENGLISH: { path: '/images/united-kingdom.png', name: 'English' },
    JAPANESE: { path: '/images/japan.png', name: 'Japanese' },
    KOREAN: { path: '/images/south-korea.png', name: 'Korean' },
    SPANISH: { path: '/images/spain.png', name: 'Spanish' },
    CHINESE: { path: '/images/china.png', name: 'Chinese' },
  };
  return flags[language] || flags.ENGLISH;
}

export function ProductCardB2B({ product, b2bPrice, isPurchasable }: Props) {
  const flagInfo = getLanguageFlag(product.language);
  const inventoryState = getProductInventoryState({
    stock: product.stock,
    releaseDate: product.releaseDate,
  });
  const releaseDate = formatReleaseDate(product.releaseDate);

  return (
    <Link href={`/b2b/product/${product.slug}`} className="h-full">
      <div className="card card-hover cursor-pointer group h-full flex flex-col">
        {product.imageUrl && (
          <div className="mb-4 h-64 bg-dark-bgSecondary rounded-lg overflow-hidden relative flex-shrink-0">
            <Image
              src={product.imageUrl}
              alt={product.name}
              fill
              unoptimized
              sizes="(min-width: 768px) 33vw, 100vw"
              className="object-cover group-hover:scale-105 transition-transform"
            />
            {/* Language flag */}
            {product.language !== 'NONE' ? (
              <div className="absolute top-3 right-3 bg-dark-surface/90 backdrop-blur rounded-lg p-1.5 shadow-elevated border border-dark-border">
                <Image
                  src={flagInfo.path}
                  alt={flagInfo.name}
                  title={flagInfo.name}
                  width={24}
                  height={16}
                  className="w-6 h-4 object-cover rounded"
                />
              </div>
            ) : null}
            {/* B2B badge */}
            <div className="absolute top-3 left-3">
              <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold tracking-wide bg-premium-gold text-dark-bg shadow-sm">
                B2B
              </span>
            </div>
          </div>
        )}

        <h3 className="text-lg font-semibold mb-2 text-text-primary group-hover:text-premium-gold transition-colors line-clamp-2 min-h-[3.5rem]">
          {product.name}
        </h3>

        {/* B2B price */}
        <div className="mb-3 space-y-1">
          <div className="flex items-center gap-2">
            {b2bPrice !== null && (
              <p className="text-premium-gold font-bold text-sm">{`Desde ${b2bPrice.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`}</p>
            )}
            <span className="text-[10px] text-text-muted">Impuestos no incluidos</span>
          </div>
        </div>

        <p className="text-sm text-text-secondary mb-4 line-clamp-2 min-h-[2.5rem]">{product.description}</p>

        <div className="mt-auto flex flex-col gap-2">
          {inventoryState.isPreorder && releaseDate ? (
            <p className="text-xs font-semibold text-text-secondary">Lanzamiento: {releaseDate}</p>
          ) : null}
          <p
            className={`text-xs font-semibold ${
              !isPurchasable ? 'text-danger' : 'text-text-secondary'
            }`}
          >
            {isPurchasable ? 'Disponible' : 'Agotado'}
          </p>
        </div>
      </div>
    </Link>
  );
}
