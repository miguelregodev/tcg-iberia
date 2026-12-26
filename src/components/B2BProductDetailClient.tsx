'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Image from 'next/image';
import Link from 'next/link';
import { B2bProductVariant, Product } from '@/types';
import { B2B_VARIANT_LABEL, configuredB2bVariants, defaultB2bVariant, getB2bVariant } from '@/lib/b2b/variants';
import { useCart } from '@/context/CartContext';
import { useB2BSession } from '@/context/B2BSessionContext';
import { useB2BPrices } from '@/hooks/useB2BPrices';
import { B2BModal } from '@/components/B2BModal';
import { getB2BStockLabel, getProductInventoryState, formatReleaseDate } from '@/lib/products/state';
import { productTypeHasGame } from '@/lib/products/categories';
import { FavoriteButton } from '@/components/FavoriteButton';
import { StockAlertButton } from '@/components/StockAlertButton';

interface Props {
  product: Product;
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

const NO_SHRINK_INFO =
  'Este producto se envía sin el plástico. Pero con el sello de fábrica intacto. Ideal para vender por sobre o en máquina expendedora.';

// Opens on mouse hover (desktop) and on click/tap (mobile); closes on Escape or outside tap.
function NoShrinkInfoTooltip() {
  const id = useId();
  const [open, setOpen] = useState(false);
  const wrapperRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!wrapperRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <span
      ref={wrapperRef}
      className="relative inline-flex"
      onPointerEnter={(e) => { if (e.pointerType === 'mouse') setOpen(true); }}
      onPointerLeave={(e) => { if (e.pointerType === 'mouse') setOpen(false); }}
    >
      <button
        type="button"
        aria-label="Información sobre No Shrink"
        aria-expanded={open}
        aria-describedby={open ? id : undefined}
        onClick={() => setOpen((v) => !v)}
        className="flex h-6 w-6 items-center justify-center rounded-full border border-premium-gold text-xs font-bold text-premium-gold hover:bg-premium-gold/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-premium-gold"
      >
        i
      </button>
      {open && (
        <span
          id={id}
          role="tooltip"
          className="absolute left-0 top-full z-20 mt-2 w-64 rounded-lg border border-dark-border bg-dark-surface p-3 text-sm text-text-primary shadow-lg"
        >
          {NO_SHRINK_INFO}
        </span>
      )}
    </span>
  );
}

export function B2BProductDetailClient({ product }: Props) {
  console.log("DETAIL COMPONENT");
  const router = useRouter();
  const { isB2B, loading: sessionLoading } = useB2BSession();

  // Non-B2B visitors get the B2B login modal; dismissing it falls back to the public page.
  const [loginDismissed, setLoginDismissed] = useState(false);
  const closeLogin = useCallback(() => setLoginDismissed(true), []);
  const redirected = useRef(false);
  console.log({
    sessionLoading,
    isB2B,
    productId: product.id,
  });
  useEffect(() => {
    if (sessionLoading || isB2B || !loginDismissed || redirected.current) return;
    redirected.current = true;
    router.replace(`/product/${product.slug}`);
  }, [isB2B, sessionLoading, loginDismissed, router, product.slug]);

  // Fetch B2B price overrides for this product
  const b2bOverrides = useB2BPrices([product.id]);
  const variantProduct = b2bOverrides.get(product.id);
  const variants = configuredB2bVariants(variantProduct);
  const [chosenVariant, setChosenVariant] = useState<B2bProductVariant | null>(null);
  const chosenIsPurchasable = chosenVariant !== null
    && variants.some((v) => v.variant === chosenVariant && v.available);
  const selectedVariant = chosenIsPurchasable
    ? chosenVariant : defaultB2bVariant(variantProduct) ?? variants.find((v) => v.variant === 'NO_SHRINK')?.variant ?? variants[0]?.variant ?? null;
  const selected = variantProduct && selectedVariant ? getB2bVariant(variantProduct, selectedVariant) : null;

  // True while the /api/b2b/prices fetch is still in-flight (map starts empty)
  const b2bPricesLoading = isB2B && b2bOverrides.size === 0;

  const [quantity, setQuantity] = useState(1);
  const [addedToCart, setAddedToCart] = useState(false);

  const { addToCart, items, error: cartError } = useCart();
  const flagInfo = getLanguageFlag(product.language);
  const releaseDate = formatReleaseDate(product.releaseDate);

  const effectivePrice = selected?.price ?? null;

  const inventoryState = getProductInventoryState({
    stock: selected?.stock ?? 0,
    releaseDate: product.releaseDate,
  });

  const inCartQuantity =
    items.find((it) => it.product.id === product.id && (it.variant ?? 'SEALED') === selectedVariant)?.quantity ?? 0;
  const maxAddable = Math.max(0, Math.min(999, selected?.stock ?? 0) - inCartQuantity);
  const reachedMax = quantity >= maxAddable;

  const handleAddToCart = async () => {
    if (maxAddable === 0 || !selectedVariant) return;
    const safeQty = Math.min(quantity, maxAddable);
    const success = await addToCart(product, safeQty, selectedVariant);
    if (!success) return;
    setAddedToCart(true);
    setTimeout(() => setAddedToCart(false), 2000);
  };

  if (sessionLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-dark-bg">
        <span className="h-8 w-8 rounded-full border-2 border-premium-gold border-t-transparent animate-spin" />
      </div>
    );
  }

  if (!isB2B) {
    return (
      <div className="min-h-screen bg-dark-bg">
        <B2BModal
          isOpen={!loginDismissed}
          onClose={closeLogin}
          redirectTo={`/b2b/product/${encodeURIComponent(product.slug)}`}
          loginAfterCustomerSignOut
        />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-dark-bg py-8 md:py-16">
      <div className="container-custom px-4">
        {/* Back link */}
        <div className="mb-6">
          <Link
            href="/b2b-catalog"
            className="inline-flex items-center gap-2 text-sm text-text-secondary hover:text-premium-gold transition-colors"
          >
            ← Volver al catálogo B2B
          </Link>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 lg:gap-16 mb-16">
          {/* Image */}
          <div className="flex flex-col gap-6">
            {product.imageUrl && (
              <div className="relative bg-dark-surface rounded-2xl shadow-elevated overflow-hidden border border-dark-border h-96 lg:h-[500px] flex items-center justify-center">
                <Image
                  src={product.imageUrl}
                  alt={product.name}
                  fill
                  unoptimized
                  sizes="(min-width: 1024px) 50vw, 100vw"
                  className="object-contain p-8"
                />
                {/* Language flag */}
                {product.language !== 'NONE' ? (
                  <div className="absolute top-4 left-4 bg-dark-surface/90 backdrop-blur rounded-lg p-2 shadow-elevated border border-dark-border">
                    <Image
                      src={flagInfo.path}
                      alt={flagInfo.name}
                      title={flagInfo.name}
                      width={32}
                      height={20}
                      className="w-8 h-5 object-cover rounded"
                    />
                  </div>
                ) : null}
                {/* B2B badge */}
                <div className="absolute top-4 right-4">
                  <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-bold tracking-wide bg-premium-gold text-dark-bg shadow-elevated">
                    B2B
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* Info */}
          <div className="flex flex-col">
            <h1 className="text-2xl lg:text-3xl font-bold text-text-primary mb-2 leading-tight">
              {product.name}
            </h1>
            {product.tcg && productTypeHasGame(product.type) && <p className="text-sm font-semibold text-text-secondary">{product.tcg.name}</p>}

            {inventoryState.isPreorder && releaseDate && (
              <p className="text-sm font-semibold text-premium-gold mb-4">
                Lanzamiento: {releaseDate}
              </p>
            )}

            <p
              role="status"
              className={`text-sm font-semibold mb-4 ${
                inventoryState.isOutOfStock ? 'text-danger' : 'text-text-secondary'
              }`}
            >
              {getB2BStockLabel(selected?.stock ?? 0)}
            </p>

            <div className="mb-6">
              {variants.length > 0 && (
                <>
                  <p id={`variant-label-${product.id}`} className="text-xs font-semibold text-text-secondary uppercase tracking-wide mb-2">
                    Formato
                  </p>
                  <div
                    role="group"
                    aria-labelledby={`variant-label-${product.id}`}
                    className="inline-flex rounded-xl border border-dark-border overflow-hidden"
                  >
                    {variants.map((option, index) => {
                      const isSelected = selectedVariant === option.variant;
                      return (
                        <button
                          key={option.variant}
                          type="button"
                          aria-pressed={isSelected}
                          disabled={!option.available}
                          onClick={() => { setChosenVariant(option.variant); setQuantity(1); setAddedToCart(false); }}
                          className={`px-4 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-premium-gold disabled:cursor-not-allowed disabled:opacity-50 ${
                            index > 0 ? 'border-l border-dark-border' : ''
                          } ${
                            isSelected
                              ? 'bg-premium-gold text-dark-bg'
                              : 'bg-dark-surface text-text-secondary hover:bg-dark-surfaceHover'
                          }`}
                        >
                          {B2B_VARIANT_LABEL[option.variant]} — {option.price?.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}€
                          {option.available && <span className="ml-1 text-xs opacity-70">({option.stock} uds.)</span>}
                        </button>
                      );
                    })}
                  </div>
                  {selectedVariant === 'NO_SHRINK' && (
                    <span className="ml-2 align-middle">
                      <NoShrinkInfoTooltip />
                    </span>
                  )}
                </>
              )}
            </div>

            {/* Price */}
            <div className="flex items-baseline gap-3 mb-8">
              {b2bPricesLoading ? (
                <div className="h-10 w-36 bg-dark-surfaceHover animate-pulse rounded-lg" />
              ) : (
                <span className="text-xl font-bold text-premium-gold">
                  {effectivePrice === null ? 'No disponible' : `${effectivePrice.toLocaleString('es-ES', { minimumFractionDigits: 2 })} €`}
                </span>
              )}
              <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-bold bg-premium-gold/15 text-premium-gold">
                Precio B2B
              </span>
              <span className="text-xs text-text-muted">Impuestos no incluidos</span>
            </div>

            {/* Description */}
            {product.description && (
              <div className="mb-8">
                <p className="text-text-secondary leading-relaxed">
                  {product.description.split('\n')[0]}
                </p>
              </div>
            )}

            {/* Notes */}
            {product.notes && (
              <div className="mb-8">
                <h3 className="text-sm font-bold text-text-primary uppercase tracking-wide mb-3">
                  Detalles
                </h3>
                <div className="space-y-2">
                  {product.notes
                    .split(',')
                    .map((n) => n.trim())
                    .filter(Boolean)
                    .map((note, i) => (
                      <p key={i} className="text-text-secondary text-sm">
                        {note}
                      </p>
                    ))}
                </div>
              </div>
            )}

            {/* Quantity */}
            <div className="mb-6 flex flex-wrap items-center gap-x-6 gap-y-2">
              <span className="text-sm font-semibold text-text-secondary uppercase tracking-wide">
                Unidades
              </span>
              <div className="flex items-center border-2 border-dark-border rounded-lg bg-dark-surface">
                <button
                  type="button"
                  onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                  disabled={quantity <= 1}
                  className="w-10 h-10 flex items-center justify-center text-text-secondary hover:text-premium-gold disabled:opacity-40 transition-colors"
                >
                  −
                </button>
                <span className="w-12 text-center font-bold text-text-primary text-sm">
                  {quantity}
                </span>
                <button
                  type="button"
                  onClick={() => setQuantity((q) => Math.min(q + 1, maxAddable))}
                  disabled={reachedMax || maxAddable === 0}
                  className="w-10 h-10 flex items-center justify-center text-text-secondary hover:text-premium-gold disabled:opacity-40 transition-colors"
                >
                  +
                </button>
              </div>
            </div>

            {cartError && <p role="alert" className="text-danger mb-3">{cartError}</p>}
            <div className="flex items-stretch gap-3 mb-4">
              {variants.length > 0 && !variants.some((option) => option.available) ? (
                <StockAlertButton
                  key={product.id}
                  productId={product.id}
                  productName={product.name}
                  productCategory={product.type ?? undefined}
                  storefront="b2b"
                  className="flex-1"
                />
              ) : (
                <button
                  type="button"
                  onClick={handleAddToCart}
                  disabled={maxAddable === 0}
                  className={`flex-1 py-4 px-8 rounded-xl text-base font-bold transition-all shadow-elevated flex items-center justify-center gap-2 ${
                    addedToCart
                      ? 'bg-success text-dark-bg scale-95'
                      : maxAddable > 0
                      ? 'bg-premium-gold hover:bg-premium-gold_dark text-dark-bg hover:scale-[1.02] active:scale-[0.98]'
                      : 'bg-dark-surfaceHover text-text-muted cursor-not-allowed'
                  }`}
                >
                  <Image
                    src="/images/add-to-cart.png"
                    alt=""
                    width={20}
                    height={20}
                    className={`w-5 h-5 ${maxAddable === 0 || addedToCart ? 'icon-invert' : ''}`}
                  />
                  {addedToCart
                    ? '✓ Añadido al carrito'
                    : inventoryState.isPreorder
                    ? 'Reservar'
                    : 'Añadir al carrito'}
                </button>
              )}
              {variants.length > 0 && (
                <FavoriteButton
                  key={product.id}
                  storefront="b2b"
                  productId={product.id}
                  productName={product.name}
                  productCategory={product.type ?? undefined}
                  productPrice={effectivePrice ?? undefined}
                  className="w-14 h-auto shrink-0"
                />
              )}
            </div>

            <p className="text-xs text-center text-text-muted">
              Las solicitudes de pedido B2B se confirman por email tras la revisión del equipo de
              ventas.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
