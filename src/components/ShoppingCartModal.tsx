'use client';

import { useCart } from '@/context/CartContext';
import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { FreeShippingProgress } from './FreeShippingProgress';
import { getFreeShippingState } from '@/lib/shipping/free-shipping';
import { formatReleaseDate, getProductInventoryState, getProductQuantityLimit, getProductStatusLabel } from '@/lib/products/state';
import { useB2BSession } from '@/context/B2BSessionContext';
import { B2B_VARIANT_LABEL } from '@/lib/b2b/variants';
import { cartLineKey } from '@/lib/b2b/cart';
import { B2B_EQUIVALENCE_SURCHARGE_RATE, B2B_IVA_RATE } from '@/lib/b2b/company';
import { B2B_MIN_BOOSTER_BOXES, countB2bBoosterBoxes } from '@/lib/b2b/order-minimum';
import { describeCartLineIssue } from '@/lib/cart-issues';

interface ShoppingCartModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function ShoppingCartModal({ isOpen, onClose }: ShoppingCartModalProps) {
  const router = useRouter();
  const { items, totalPrice, shippingCost, finalPrice, removeFromCart, updateQuantity, clearCart, cartId, error: cartError, isRevalidating, itemIssues, revalidateB2bCart, validateRetailCart } = useCart();
  const { isB2B, customer } = useB2BSession();
  const [isCheckingOut, setIsCheckingOut] = useState(false);
  const [isSubmittingB2B, setIsSubmittingB2B] = useState(false);
  const [b2bNotes, setB2bNotes] = useState('');
  const [b2bSuccess, setB2bSuccess] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const freeShippingState = useMemo(() => getFreeShippingState(totalPrice), [totalPrice]);

  useEffect(() => {
    if (!isOpen) return;
    if (isB2B) void revalidateB2bCart();
    else void validateRetailCart();
  }, [isOpen, isB2B, revalidateB2bCart, validateRetailCart]);

  const hasItemIssues = items.some((item) => itemIssues[cartLineKey(item)]);

  /** Compute the effective unit price for a cart line under the active session. */
  const effectiveUnitPrice = (item: (typeof items)[number]): number => {
    if (!isB2B) {
      return item.product.discountPercentage
        ? Number(item.product.price) * (1 - Number(item.product.discountPercentage) / 100)
        : Number(item.product.price);
    }
    return Number(item.product.price);
  };

  /**
   * B2B totals.
   *
   * Per-line wholesale prices are VAT-excluded, so the base is the sum of the
   * lines and IVA (21%) is added on top.
   */
  const b2bSubtotal = useMemo(() => {
    if (!isB2B) return 0;
    const total = items.reduce((sum, i) => sum + effectiveUnitPrice(i) * i.quantity, 0);
    return Math.round(total * 100) / 100;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, isB2B]);
  const b2bIva = useMemo(
    () => (isB2B ? Math.round(b2bSubtotal * B2B_IVA_RATE * 100) / 100 : 0),
    [b2bSubtotal, isB2B]
  );
  // Recargo de Equivalencia: same rule as the server (src/lib/b2b/pricing.ts), on the taxable base.
  const b2bSurcharge =
    isB2B && customer?.equivalenceSurcharge
      ? Math.round(b2bSubtotal * B2B_EQUIVALENCE_SURCHARGE_RATE * 100) / 100
      : 0;
  const b2bTotal = Math.round((b2bSubtotal + b2bIva + b2bSurcharge) * 100) / 100;
  const b2bBoosterBoxes = isB2B
    ? countB2bBoosterBoxes(items.map((i) => ({ type: i.product.type, quantity: i.quantity })))
    : 0;
  const b2bMissingBoxes = Math.max(0, B2B_MIN_BOOSTER_BOXES - b2bBoosterBoxes);

  if (!isOpen) return null;

  const handleCheckout = async () => {
    setIsCheckingOut(true);
    setError(null);

    try {
      const issues = await validateRetailCart();
      if (Object.keys(issues).length > 0) {
        setIsCheckingOut(false);
        return;
      }
      // Redirect to checkout page with customer data form
      router.push('/checkout');
      onClose();
    } catch (err) {
      const errorMessage =
        err instanceof Error ? err.message : 'Checkout error';

      setError(errorMessage);
      setIsCheckingOut(false);
    }
  };

  const handleB2bSubmit = async () => {
    if (items.length === 0) return;
    setIsSubmittingB2B(true);
    setError(null);
    setB2bSuccess(null);

    // Only identity and quantity cross the trust boundary; the server reprices.
    const payload = items.map((i) => ({
      productId: i.product.id,
      variant: i.variant ?? 'SEALED',
      quantity: i.quantity,
    }));

    try {
      const res = await fetch('/api/b2b/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ items: payload, notes: b2bNotes.trim() || undefined, idempotencyKey: cartId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? 'No se pudo registrar la solicitud.');
        // Stock may have changed since the cart was validated: re-flag the affected lines.
        void revalidateB2bCart();
        return;
      }
      setB2bSuccess(
        `Solicitud enviada. Nº ${data.order?.orderNumber ?? ''}. Recibirás la factura por email en cuanto aprobemos el pedido.`
      );
      clearCart();
    } catch {
      setError('No se pudo enviar la solicitud. Inténtalo de nuevo.');
    } finally {
      setIsSubmittingB2B(false);
    }
  };

  return (
    <>
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-black bg-opacity-50 z-40"
        onClick={onClose}
      />

      {/* Modal */}
      <div
        className="fixed inset-0 flex items-center justify-center z-50 p-2 sm:p-4"
        onClick={onClose}
      >
        <div
          className="bg-dark-surface border border-dark-border rounded-2xl shadow-elevated w-full max-w-2xl max-h-[92vh] flex flex-col overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="flex-shrink-0 bg-dark-surface border-b border-dark-border px-4 py-3 sm:px-6 sm:py-4 flex justify-between items-center">
            <h2 className="text-lg sm:text-2xl font-bold text-text-primary">
              Tu Bolsa
            </h2>
            {items.length > 0 && (
              <button
                type="button"
                disabled={isCheckingOut || isSubmittingB2B}
                onClick={() => {
                  clearCart();
                  setError(null);
                  setB2bNotes('');
                  setB2bSuccess(null);
                }}
                className="ml-auto mr-3 rounded-lg border border-danger/30 px-3 py-2 text-sm font-semibold text-danger hover:bg-danger-bg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger disabled:cursor-not-allowed disabled:opacity-50"
              >
                Vaciar carrito
              </button>
            )}
            <button
              onClick={onClose}
              className="text-text-secondary hover:text-premium-gold transition-colors"
              aria-label="Close modal"
            >
              <svg
                className="w-5 h-5 sm:w-6 sm:h-6"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M6 18L18 6M6 6l12 12"
                />
              </svg>
            </button>
          </div>

          {/* Scrollable content */}
          <div className="flex-1 overflow-y-auto p-3 sm:p-6 min-h-0">
            {(error || cartError) && (
              <div className="mb-4 p-3 sm:p-4 bg-danger-bg border border-danger/30 rounded-lg">
                <p role="alert" className="text-danger text-xs sm:text-sm font-semibold">Error: {error || cartError}</p>
              </div>
            )}

            {items.length === 0 ? (
              <div className="text-center py-12">
                <p role="status" className="text-text-secondary text-lg mb-4">El carrito está vacío</p>
                <button
                  onClick={onClose}
                  className="text-premium-gold hover:text-premium-gold_dark font-semibold"
                >
                  Continuar Comprando
                </button>
              </div>
            ) : (
              <>
                {isB2B ? (
                  <div
                    role="status"
                    aria-live="polite"
                    className={`mb-4 sm:mb-6 rounded-lg border p-3 text-xs sm:text-sm ${b2bMissingBoxes > 0 ? 'border-premium-gold/40 bg-dark-bgSecondary text-text-primary' : 'border-success/30 bg-success-bg text-success'}`}
                  >
                    <p className="font-semibold">
                      {b2bMissingBoxes > 0
                        ? `Añade ${b2bMissingBoxes} booster ${b2bMissingBoxes === 1 ? 'box' : 'boxes'} más para alcanzar el pedido mínimo (${B2B_MIN_BOOSTER_BOXES}).`
                        : `Pedido mínimo alcanzado: ${b2bBoosterBoxes} booster boxes.`}
                    </p>
                    <p className="mt-1 text-text-secondary">Envío gratuito en todos los pedidos B2B.</p>
                  </div>
                ) : (
                  <FreeShippingProgress
                    state={freeShippingState}
                    context="mini_cart"
                    className="mb-4 sm:mb-6"
                  />
                )}

                {/* Items List */}
                <div className="space-y-2 sm:space-y-4">
                  {items.map(item => {
                    const finalUnitPrice = effectiveUnitPrice(item);
                    const itemTotal = finalUnitPrice * item.quantity;
                    const inventoryState = getProductInventoryState({
                      stock: item.product.stock,
                      releaseDate: item.product.releaseDate,
                    });
                    const releaseDate = formatReleaseDate(item.product.releaseDate);
                    const quantityLimit = isB2B ? null : getProductQuantityLimit(inventoryState);
                    // Sellado and Apertura en Directo lines share one stock pool.
                    const baseId = item.product.id.replace(/_live$/, '');
                    const otherVariantQuantity = items
                      .filter((i) => i.product.id !== item.product.id && i.product.id.replace(/_live$/, '') === baseId)
                      .reduce((sum, i) => sum + i.quantity, 0);
                    const atMax = isB2B ? item.quantity >= Math.min(999, item.product.stock) : quantityLimit !== null && item.quantity + otherVariantQuantity >= quantityLimit;
                    const issue = itemIssues[cartLineKey(item)];
                    const adjustTo = issue?.reason === 'insufficient_stock' && issue.available ? issue.available : null;

                    return (
                      <div
                        key={cartLineKey(item)}
                        className={`flex gap-2 sm:gap-4 items-start border rounded-lg p-2 sm:p-4 ${issue ? 'border-danger/60 bg-danger-bg/40' : 'border-dark-border'}`}
                      >
                        {/* Product Image */}
                        {item.product.imageUrl && (
                          <div className="flex-shrink-0 w-14 h-14 sm:w-24 sm:h-24 bg-dark-bgSecondary rounded-lg overflow-hidden">
                            <img
                              src={item.product.imageUrl}
                              alt={item.product.name}
                              className="w-full h-full object-contain p-1 sm:p-2"
                            />
                          </div>
                        )}

                        {/* Product Details */}
                        <div className="flex-grow min-w-0">
                          <h3 className="text-xs sm:text-base font-bold text-text-primary mb-0.5 sm:mb-1 line-clamp-2">
                            {item.product.name}
                          </h3>
                          {/* Variant badge */}
                          {isB2B && <span className="inline-block text-xs font-semibold text-premium-gold">{B2B_VARIANT_LABEL[item.variant ?? 'SEALED']}</span>}
                          {!isB2B && (item.product.id.endsWith('_live') || item.product.liveOpeningPrice != null) && (
                            <span className={`inline-block text-[10px] sm:text-xs font-semibold px-1.5 sm:px-2 py-0.5 rounded-full mb-0.5 sm:mb-1 ${
                              item.product.id.endsWith('_live')
                                ? 'bg-warning-bg text-warning'
                                : 'bg-premium-gold/15 text-premium-gold'
                            }`}>
                              {item.product.id.endsWith('_live') ? 'Apertura en Directo' : 'Sellado'}
                            </span>
                          )}
                          <p className={`text-[10px] sm:text-xs font-semibold mb-0.5 sm:mb-1 ${
                            inventoryState.isPreorder ? 'text-premium-gold' : 'text-text-secondary'
                          }`}>
                            {isB2B
                              ? inventoryState.isPreorder
                                ? getProductStatusLabel(inventoryState)
                                : 'Disponible'
                              : getProductStatusLabel(inventoryState)}
                          </p>
                          {inventoryState.isPreorder && releaseDate ? (
                            <p className="text-[10px] sm:text-xs text-text-secondary mb-0.5 sm:mb-1">
                              Lanzamiento: {releaseDate}
                            </p>
                          ) : null}
                          <p className="text-xs sm:text-sm text-text-secondary mb-1 sm:mb-2">
                            {finalUnitPrice.toFixed(2)}€ / ud
                            {isB2B && (
                              <>
                                <span className="ml-1 inline-block px-1.5 py-0.5 rounded text-[10px] font-bold tracking-wide bg-premium-gold/15 text-premium-gold">
                                  B2B
                                </span>
                                <span className="ml-1 text-[10px] text-text-muted">
                                  Impuestos no incluidos
                                </span>
                              </>
                            )}
                          </p>
                          {!isB2B && item.product.discountPercentage && (
                            <p className="text-[10px] sm:text-xs text-premium-gold font-semibold mb-1 sm:mb-2">
                              -{Math.round(Number(item.product.discountPercentage))}% discount applied
                            </p>
                          )}

                          {/* Quantity Selector */}
                          <div className="flex items-center gap-1 sm:gap-2">
                            <button
                              onClick={() =>
                                updateQuantity(
                                  item.product.id,
                                  item.quantity - 1,
                                  item.variant
                                )
                              }
                              className="px-2 py-0.5 sm:px-3 sm:py-1 text-xs sm:text-base border border-dark-border rounded hover:bg-dark-surfaceHover transition-colors"
                            >
                              −
                            </button>
                            <span className="px-2 sm:px-4 py-0.5 sm:py-1 text-xs sm:text-base font-semibold text-text-primary min-w-8 sm:min-w-12 text-center">
                              {item.quantity}
                            </span>
                            <button
                              onClick={() =>
                                updateQuantity(
                                  item.product.id,
                                  item.quantity + 1,
                                  item.variant
                                )
                              }
                              disabled={atMax || !!issue || (isB2B && isRevalidating)}
                              aria-label="Aumentar cantidad"
                              className="px-2 py-0.5 sm:px-3 sm:py-1 text-xs sm:text-base border border-dark-border rounded hover:bg-dark-surfaceHover transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                              +
                            </button>
                          </div>
                          {issue && (
                            <div className="mt-1.5 sm:mt-2">
                              <p role="alert" className="text-[11px] sm:text-xs font-semibold text-danger">
                                {describeCartLineIssue(issue, { showStock: isB2B })}
                              </p>
                              {adjustTo !== null && (
                                <button
                                  type="button"
                                  onClick={() => updateQuantity(item.product.id, adjustTo, item.variant)}
                                  disabled={isB2B && isRevalidating}
                                  className="mt-1 text-[11px] sm:text-xs font-semibold text-premium-gold underline hover:text-premium-gold_dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-premium-gold rounded disabled:opacity-50"
                                >
                                  {isB2B ? `Ajustar a ${adjustTo} ${adjustTo === 1 ? 'unidad' : 'unidades'}` : 'Ajustar a la cantidad disponible'}
                                </button>
                              )}
                            </div>
                          )}
                        </div>

                        {/* Price and Remove */}
                        <div className="flex-shrink-0 text-right">
                          <p className="text-xs sm:text-sm font-bold text-text-primary mb-1.5 sm:mb-3">
                            {itemTotal.toFixed(2)}€
                          </p>
                          <button
                            onClick={() => removeFromCart(item.product.id, item.variant)}
                            className="text-danger hover:opacity-80 text-xs sm:text-sm font-semibold transition-colors"
                          >
                            Eliminar
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </div>

          {/* Footer: summary + checkout stay visible without scrolling */}
          {items.length > 0 && (
            <div className="flex-shrink-0 border-t border-dark-border p-3 sm:p-6">
              {hasItemIssues && (
                <p role="status" aria-live="polite" className="mb-2 sm:mb-3 text-xs sm:text-sm font-semibold text-danger">
                  Hay productos marcados sin stock suficiente. Elimínalos o reduce la cantidad para continuar.
                </p>
              )}
              {isB2B ? (
                <>
                  <div className="bg-dark-bgSecondary border border-dark-border rounded-lg p-3 sm:p-4 mb-3 sm:mb-4">
                    <div className="flex items-center gap-2 text-[11px] sm:text-xs font-semibold text-premium-gold uppercase tracking-wide mb-2 sm:mb-3">
                      <span className="inline-block h-2 w-2 rounded-full bg-premium-gold" />
                      Solicitud mayorista B2B
                      {customer?.companyName && (
                        <span className="ml-1 text-text-secondary normal-case font-medium">
                          · {customer.companyName}
                        </span>
                      )}
                    </div>
                    <div className="flex justify-between items-center mb-1.5 sm:mb-2 text-xs sm:text-base">
                      <span className="text-text-secondary">Base imponible:</span>
                      <span className="font-semibold text-text-primary">
                        {b2bSubtotal.toFixed(2)}€
                      </span>
                    </div>
                    <div className="flex justify-between items-center mb-1.5 sm:mb-2 text-xs sm:text-base">
                      <span className="text-text-secondary">IVA (21%):</span>
                      <span className="font-semibold text-text-primary">
                        {b2bIva.toFixed(2)}€
                      </span>
                    </div>
                    {b2bSurcharge > 0 && (
                      <div className="flex justify-between items-center mb-1.5 sm:mb-2 text-xs sm:text-base">
                        <span className="text-text-secondary">Recargo de Equivalencia (5,2%):</span>
                        <span className="font-semibold text-text-primary">
                          {b2bSurcharge.toFixed(2)}€
                        </span>
                      </div>
                    )}
                    <div className="flex justify-between items-center mb-1.5 sm:mb-2 text-xs sm:text-base">
                      <span className="text-text-secondary">Envío:</span>
                      <span className="font-semibold text-success">Gratis</span>
                    </div>
                    <div className="border-t border-dark-border pt-2 sm:pt-3 flex justify-between items-center">
                      <span className="text-xs sm:text-sm font-bold text-text-primary">Total:</span>
                      <span className="text-base sm:text-lg font-bold text-premium-gold">
                        {b2bTotal.toFixed(2)}€
                      </span>
                    </div>
                    <p className="text-[11px] sm:text-xs text-text-muted mt-2">
                      El pedido se preparará una vez la factura haya sido abonada.
                    </p>
                  </div>

                  {b2bSuccess ? (
                    <div className="mb-4 p-3 sm:p-4 bg-success-bg border border-success/30 rounded-lg text-xs sm:text-sm text-success">
                      {b2bSuccess}
                    </div>
                  ) : (
                    <>
                      <label
                        htmlFor="b2b-notes"
                        className="block text-xs sm:text-sm font-medium text-text-secondary mb-1"
                      >
                        Notas para el equipo comercial (opcional)
                      </label>
                      <textarea
                        id="b2b-notes"
                        value={b2bNotes}
                        onChange={(e) => setB2bNotes(e.target.value)}
                        rows={2}
                        maxLength={2000}
                        placeholder="Instrucciones especiales, plazos, etc."
                        className="w-full mb-3 sm:mb-4 rounded-lg border border-dark-border bg-dark-bgSecondary text-text-primary placeholder-text-muted px-3 py-2 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-premium-gold"
                      />
                      <button
                        onClick={handleB2bSubmit}
                        disabled={isSubmittingB2B || isRevalidating || hasItemIssues || items.length === 0 || b2bMissingBoxes > 0}
                        className="w-full btn btn-primary disabled:opacity-60 text-sm sm:text-base py-2 sm:py-2.5"
                      >
                        {isSubmittingB2B ? 'Enviando…' : 'Solicitar Pedido'}
                      </button>
                    </>
                  )}
                </>
              ) : (
                <>
                  <div className="bg-dark-bgSecondary border border-dark-border rounded-lg p-3 sm:p-4 mb-3 sm:mb-6">
                    <div className="flex justify-between items-center mb-1.5 sm:mb-3 text-xs sm:text-base">
                      <span className="text-text-secondary">Total:</span>
                      <span className="font-semibold text-text-primary">
                        {(totalPrice / 1.21).toFixed(2)}€
                      </span>
                    </div>
                    <div className="flex justify-between items-center mb-1.5 sm:mb-3 text-xs sm:text-base">
                      <span className="text-text-secondary">IVA:</span>
                      <span className="font-semibold text-text-primary">
                        {(totalPrice - totalPrice / 1.21).toFixed(2)}€
                      </span>
                    </div>
                    <div className="flex justify-between items-center mb-1.5 sm:mb-3 text-xs sm:text-base">
                      <span className="text-text-secondary">Envío:</span>
                      <span className="font-semibold text-text-primary">
                        {shippingCost === 0 ? 'Gratis' : `${shippingCost.toFixed(2)}€`}
                      </span>
                    </div>
                    <div className="border-t border-dark-border pt-2 sm:pt-3 flex justify-between items-center">
                      <span className="text-xs sm:text-sm font-bold text-text-primary">Total:</span>
                      <span className="text-base sm:text-lg font-bold text-premium-gold">
                        {finalPrice.toFixed(2)}€
                      </span>
                    </div>
                  </div>

                  {/* Checkout Button */}
                  <button
                    onClick={handleCheckout}
                    disabled={isCheckingOut || hasItemIssues || items.length === 0}
                    className="w-full btn btn-primary disabled:opacity-60 text-sm sm:text-base py-2 sm:py-2.5"
                  >
                    {isCheckingOut ? 'Procesando...' : 'Ir a Pagar'}
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </>
  );
}
