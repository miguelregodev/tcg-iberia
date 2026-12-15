'use client';

import { rememberPendingCheckout, useCart } from '@/context/CartContext';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import * as Sentry from '@sentry/nextjs';
import { trackCheckoutFailed, trackCheckoutStarted, trackUserRegistered } from '@/lib/analytics/events';
import { FreeShippingProgress } from './FreeShippingProgress';
import { calculateSubtotal, getFreeShippingState } from '@/lib/shipping/free-shipping';
import { isCanaryIslandsPostalCode, isValidSpanishPostalCode } from '@/lib/shipping/postal-codes';
import { estimateShippingCost } from '@/lib/shipping/client-calculator';
import { SHIPPING_CONFIG } from '@/lib/shipping/config';
import { createOrderItemSnapshot } from '@/lib/orders/items';
import { formatReleaseDate, getProductInventoryState, getProductStatusLabel } from '@/lib/products/state';
import { LoyaltyTierProgress } from '@/components/LoyaltyTierProgress';
import { formatLoyaltyPoints, type TierTrackItem } from '@/lib/loyalty/presentation';
import { computeRetailCartIssues } from '@/lib/cart-issues';
import { cartLineKey } from '@/lib/b2b/cart';

interface LoyaltyQuote {
  available: string;
  reserved: string;
  pointsPerEuro: string;
  minimum: string;
  increment: string;
  tier: string;
  multiplier: string;
  nextTier: string | null;
  remaining: string;
  remainingAfterOrder: string | null;
  earnedPoints: string;
  pointsToRedeem: string;
  progress: number;
  tiers: TierTrackItem[];
  productGross: string;
  discount: string;
  shipping: string;
  net: string;
  vat: string;
  total: string;
}

export function CheckoutForm() {
  const router = useRouter();
  const { data: session, status } = useSession();
  const {
    items,
    totalPrice,
    totalQuantity,
    shippingCost: defaultShippingCost,
    finalPrice,
    cartId,
    isHydrated,
    updateQuantity,
    updateItemPricing,
  } = useCart();
  const [isProcessing, setIsProcessing] = useState(false);
  const [isValidatingStock, setIsValidatingStock] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stockWarning, setStockWarning] = useState<string[] | null>(null);
  const [quantityWarning, setQuantityWarning] = useState<string[] | null>(null);
  const [priceWarning, setPriceWarning] = useState<string[] | null>(null);
  const [postalCodeFilled, setPostalCodeFilled] = useState(false);
  const [postalCodeError, setPostalCodeError] = useState<string | null>(null);
  const [calculatedShippingCost, setCalculatedShippingCost] = useState<number | null>(null);
  const [isCanaryZone, setIsCanaryZone] = useState(false);
  const [groupedShipping, setGroupedShipping] = useState(false);
  const [redeemLoyaltyPoints, setRedeemLoyaltyPoints] = useState(false);
  const [loyaltyInfo, setLoyaltyInfo] = useState<LoyaltyQuote | null>(null);
  const [loyaltyQuote, setLoyaltyQuote] = useState<LoyaltyQuote | null>(null);
  const [loyaltyError, setLoyaltyError] = useState<string | null>(null);
  const didRunInitialStockCheck = useRef(false);

  const isAuthenticated = status === 'authenticated';

  const [formData, setFormData] = useState({
    fullName: '',
    email: '',
    phone: '',
    shippingAddress: '',
    shippingPostalCode: '',
    shippingCity: '',
    shippingLocality: '',
    shippingProvince: '',
  });

  const freeShippingState = useMemo(() => getFreeShippingState(totalPrice), [totalPrice]);

  const effectiveTotal = useMemo(() => {
    if (groupedShipping) return totalPrice;
    if (postalCodeFilled && calculatedShippingCost !== null) return totalPrice + calculatedShippingCost;
    return finalPrice;
  }, [groupedShipping, totalPrice, postalCodeFilled, calculatedShippingCost, finalPrice]);

  // Recalculate shipping cost when cart items change (and postal code is already filled)
  useEffect(() => {
    if (!postalCodeFilled || !formData.shippingPostalCode) return;

    // Check if order qualifies for free shipping (not available in Canary Islands)
    const isCanary = isCanaryIslandsPostalCode(formData.shippingPostalCode);
    const qualifiesForFreeShipping = !isCanary && freeShippingState.qualified;
    
    if (qualifiesForFreeShipping) {
      setCalculatedShippingCost(0);
    } else {
      // Recalculate shipping cost based on updated items
      const shippingCost = estimateShippingCost(
        items.map(item => ({
          quantity: item.quantity,
          weightGrams: item.product.weightGrams,
        })),
        formData.shippingPostalCode
      );
      setCalculatedShippingCost(shippingCost);
    }
  }, [items, totalPrice, freeShippingState, formData.shippingPostalCode, postalCodeFilled]);

  useEffect(() => {
    if (status !== 'authenticated') return;

    let cancelled = false;

    const prefillProfile = async () => {
      try {
        const response = await fetch('/api/user/profile', { cache: 'no-store' });
        if (!response.ok) return;

        const json = await response.json();
        const profile = json?.data;
        if (!profile || cancelled) return;

        setFormData((prev) => ({
          fullName: prev.fullName || profile.fullName || '',
          email: prev.email || profile.email || session?.user?.email || '',
          phone: prev.phone || profile.phone || '',
          shippingAddress: prev.shippingAddress || profile.addressLine || '',
          shippingPostalCode: prev.shippingPostalCode || profile.postalCode || '',
          shippingCity: prev.shippingCity || profile.city || '',
          shippingLocality: prev.shippingLocality || profile.locality || '',
          shippingProvince: prev.shippingProvince || profile.province || '',
        }));
      } catch (err) {
        Sentry.captureException(err, {
          tags: { module: 'checkout', action: 'prefill_profile' },
        });
      }
    };

    prefillProfile();

    return () => {
      cancelled = true;
    };
  }, [session?.user?.email, status]);

  const loyaltyQuoteBody = useMemo(() => JSON.stringify({
    items: items.map((item) => createOrderItemSnapshot(item.product, item.quantity)),
    postalCode: formData.shippingPostalCode,
    groupedShipping,
    redeemAll: redeemLoyaltyPoints,
  }), [items, formData.shippingPostalCode, groupedShipping, redeemLoyaltyPoints]);

  useEffect(() => {
    setLoyaltyQuote(null);
    setLoyaltyError(null);
    if (!isAuthenticated || !isValidSpanishPostalCode(formData.shippingPostalCode) || items.length === 0) {
      if (!isAuthenticated) setLoyaltyInfo(null);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await fetch('/api/user/loyalty/checkout', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: loyaltyQuoteBody,
          signal: controller.signal,
        });
        if (response.status === 404) {
          setLoyaltyInfo(null);
          return;
        }
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'No se pudo calcular el canje.');
        setLoyaltyInfo(data);
        setLoyaltyQuote(data);
      } catch (error) {
        if (controller.signal.aborted) return;
        Sentry.captureException(error, { tags: { module: 'checkout', action: 'loyalty_quote' } });
        setLoyaltyError(error instanceof Error ? error.message : 'No se pudo calcular el canje.');
      }
    }, 300);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [isAuthenticated, formData.shippingPostalCode, items.length, loyaltyQuoteBody]);

  // Re-validates current cart items against live stock and pricing. Any item that's no
  // longer purchasable (out of stock / unpublished / deleted) gets its quantity zeroed out
  // (removing it from the cart), triggering the shipping-cost recalculation effect
  // above. Lines exceeding the live stock are reduced to what is left. Items whose price or
  // discount changed since they were added get refreshed in the cart. Returns whether every
  // item was valid, the names that were removed/reduced, and the names whose pricing was updated.
  const validateCartStock = useCallback(async (): Promise<{
    ok: boolean;
    removedNames: string[];
    adjustedNames: string[];
    priceChangedNames: string[];
  }> => {
    if (items.length === 0) return { ok: true, removedNames: [], adjustedNames: [], priceChangedNames: [] };

    const realIds = Array.from(new Set(items.map((item) => item.product.id.replace(/_live$/, ''))));

    try {
      const response = await fetch('/api/products/stock-check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ productIds: realIds }),
      });

      if (!response.ok) {
        // Fail open: don't block checkout on a transient stock-check error.
        return { ok: true, removedNames: [], adjustedNames: [], priceChangedNames: [] };
      }

      const { data } = (await response.json()) as {
        data: {
          id: string;
          stock: number;
          canPurchase: boolean;
          price: number;
          liveOpeningPrice: number | null;
          discountPercentage: number | null;
        }[];
      };
      const byId = new Map(data.map((d) => [d.id, d]));

      const removedNames: string[] = [];
      const adjustedNames: string[] = [];
      const priceChangedNames: string[] = [];
      const pricingUpdates: { productId: string; price: number; discountPercentage: number | null }[] = [];
      const issues = computeRetailCartIssues(
        items,
        new Map(data.map((d) => [d.id, { canPurchase: d.canPurchase, stock: d.stock }])),
        cartLineKey,
      );
      for (const item of items) {
        const realId = item.product.id.replace(/_live$/, '');
        const current = byId.get(realId);
        const issue = issues[cartLineKey(item)];
        if (!current?.canPurchase || (issue && !issue.available)) {
          removedNames.push(item.product.name);
          updateQuantity(item.product.id, 0);
          continue;
        }
        if (issue?.available) {
          adjustedNames.push(item.product.name);
          updateQuantity(item.product.id, issue.available);
        }

        const isLive = item.product.id.endsWith('_live');
        const currentPrice = isLive ? current.liveOpeningPrice : current.price;
        if (currentPrice == null) continue;
        const currentDiscount = current.discountPercentage;

        const priceChanged = Math.abs(Number(item.product.price) - currentPrice) > 0.005;
        const discountChanged =
          Math.abs(Number(item.product.discountPercentage ?? 0) - Number(currentDiscount ?? 0)) > 0.005;
        if (priceChanged || discountChanged) {
          priceChangedNames.push(item.product.name);
          pricingUpdates.push({
            productId: item.product.id,
            price: currentPrice,
            discountPercentage: currentDiscount,
          });
        }
      }

      updateItemPricing(pricingUpdates);

      return { ok: removedNames.length === 0 && adjustedNames.length === 0, removedNames, adjustedNames, priceChangedNames };
    } catch (err) {
      Sentry.captureException(err, {
        tags: { module: 'checkout', action: 'validate_stock' },
      });
      // Fail open: don't block checkout on a transient network error.
      return { ok: true, removedNames: [], adjustedNames: [], priceChangedNames: [] };
    }
  }, [items, updateQuantity, updateItemPricing]);

  // Run the stock check once, right after the cart finishes loading from localStorage.
  useEffect(() => {
    if (!isHydrated || didRunInitialStockCheck.current) return;
    didRunInitialStockCheck.current = true;

    validateCartStock().then(({ removedNames, adjustedNames, priceChangedNames }) => {
      if (removedNames.length > 0) {
        setStockWarning(removedNames);
      }
      if (adjustedNames.length > 0) {
        setQuantityWarning(adjustedNames);
      }
      if (priceChangedNames.length > 0) {
        setPriceWarning(priceChangedNames);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isHydrated]);

  if (items.length === 0) {
    return (
      <div className="max-w-6xl mx-auto space-y-4">
        {stockWarning && stockWarning.length > 0 && (
          <div className="p-4 bg-warning-bg border border-warning/30 rounded-lg text-center">
            <p className="text-warning font-semibold mb-1">Algunos productos ya no están disponibles</p>
            <p className="text-warning text-sm">
              Hemos eliminado de tu pedido: {stockWarning.join(', ')}.
            </p>
          </div>
        )}
        <div className="bg-dark-surface border border-dark-border rounded-lg shadow-elevated p-8 text-center">
          <p className="text-text-secondary text-lg mb-4">Tu carrito está vacío</p>
          <Link href="/" className="text-premium-gold hover:text-premium-gold_dark font-semibold">
            Volver a la tienda
          </Link>
        </div>
      </div>
    );
  }

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { name, value } = e.target;
    setFormData(prev => ({ ...prev, [name]: value }));
    
    // Recalculate shipping cost every time postal code changes
    if (name === 'shippingPostalCode') {
      if (value.trim().length > 0) {
        // Validate postal code format (5 digits, all numeric)
        if (!isValidSpanishPostalCode(value)) {
          setPostalCodeError('El código postal debe tener 5 dígitos numéricos');
          setPostalCodeFilled(false);
          setCalculatedShippingCost(null);
          setIsCanaryZone(false);
          return;
        }
        
        // Valid postal code - clear error and calculate shipping
        setPostalCodeError(null);
        setPostalCodeFilled(true);
        const isCanary = isCanaryIslandsPostalCode(value);
        setIsCanaryZone(isCanary);
        
        // Check if order qualifies for free shipping (not available in Canary Islands)
        const qualifiesForFreeShipping = !isCanary && freeShippingState.qualified;
        if (qualifiesForFreeShipping) {
          // Order amount meets or exceeds the free shipping limit AND is not Canary Islands
          setCalculatedShippingCost(0);
        } else {
          // Calculate real-time shipping cost estimate
          const shippingCost = estimateShippingCost(
            items.map(item => ({
              quantity: item.quantity,
              weightGrams: item.product.weightGrams,
            })),
            value
          );
          setCalculatedShippingCost(shippingCost);
        }
      } else {
        setPostalCodeFilled(false);
        setPostalCodeError(null);
        setCalculatedShippingCost(null);
        setIsCanaryZone(false);
      }
    }
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);
    setStockWarning(null);
    setQuantityWarning(null);
    setPriceWarning(null);
    if (redeemLoyaltyPoints && !loyaltyQuote) {
      setError('Espera a que se confirme el resumen de puntos o revisa la cantidad.');
      return;
    }
    const pointsToRedeem = redeemLoyaltyPoints ? loyaltyQuote?.pointsToRedeem ?? '0' : '0';

    // Re-validate stock and pricing right before paying: if anything went out of stock or
    // its price/discount changed since the cart was loaded, update the cart, warn the
    // customer, and stop here — do NOT redirect to Redsys. The customer must review the
    // new totals and submit again.
    setIsValidatingStock(true);
    const { ok, removedNames, adjustedNames, priceChangedNames } = await validateCartStock();
    setIsValidatingStock(false);

    if (priceChangedNames.length > 0) {
      setPriceWarning(priceChangedNames);
    }

    if (!ok) {
      if (removedNames.length > 0) setStockWarning(removedNames);
      if (adjustedNames.length > 0) setQuantityWarning(adjustedNames);
      return;
    }

    if (priceChangedNames.length > 0) {
      return;
    }

    setIsProcessing(true);

    trackCheckoutStarted({
      amount: finalPrice,
      paymentMethod: 'redsys',
    });

    try {
      // Validate form data
      if (
        !formData.fullName ||
        !formData.email ||
        !formData.phone ||
        !formData.shippingAddress ||
        !formData.shippingPostalCode ||
        !formData.shippingCity ||
        !formData.shippingLocality ||
        !formData.shippingProvince
      ) {
        throw new Error('Por favor completa todos los campos');
      }

      // Validate postal code format
      if (!isValidSpanishPostalCode(formData.shippingPostalCode)) {
        throw new Error('El código postal debe tener 5 dígitos numéricos');
      }

      // Prepare checkout items
      const checkoutItems = items.map((item) => createOrderItemSnapshot(item.product, item.quantity));

      // Create Redsys payment with customer data
      const response = await fetch('/api/payments/redsys/create', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          items: checkoutItems,
          customerData: formData,
          groupedShipping: isAuthenticated && groupedShipping,
          cartId,
          ...(Number(pointsToRedeem) > 0 && loyaltyQuote ? { loyaltyPoints: pointsToRedeem, loyaltyExpectedTotal: loyaltyQuote.total } : {}),
        }),
      });

      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.error || 'Error al crear el pago');
      }

      const paymentData = await response.json();

      // Track user registration if first time
      const alreadyTracked = window.localStorage.getItem('tcg_user_registered');
      if (!alreadyTracked) {
        trackUserRegistered({
          source: 'checkout',
        });
        window.localStorage.setItem('tcg_user_registered', '1');
      }

      // Submit payment form to Redsys
      const form = document.createElement('form');
      form.method = 'POST';
      form.action = paymentData.url;

      const createInput = (name: string, value: string) => {
        const input = document.createElement('input');
        input.type = 'hidden';
        input.name = name;
        input.value = value;
        form.appendChild(input);
      };

      createInput('Ds_SignatureVersion', paymentData.Ds_SignatureVersion);
      createInput('Ds_MerchantParameters', paymentData.Ds_MerchantParameters);
      createInput('Ds_Signature', paymentData.Ds_Signature);

      rememberPendingCheckout(paymentData.orderNumber, cartId);
      document.body.appendChild(form);
      form.submit();
    } catch (err) {
      const errorMessage =
        err instanceof Error ? err.message : 'Error en el checkout';

      trackCheckoutFailed({
        amount: finalPrice,
        paymentMethod: 'redsys',
        reason: errorMessage,
      });

      Sentry.captureException(err, {
        tags: {
          module: 'checkout',
        },
        extra: {
          page: '/checkout',
          amount: finalPrice,
        },
      });

      setError(errorMessage);
      setIsProcessing(false);
    }
  };

  const renderGroupedShippingOption = (helpId: string) => (
    <div className="mt-4 border border-dark-border rounded-lg p-4 bg-dark-bgSecondary">
      <label className="flex items-start gap-3 cursor-pointer select-none">
        <input
          type="checkbox"
          checked={groupedShipping}
          onChange={(e) => setGroupedShipping(e.target.checked)}
          className="mt-1 h-4 w-4 rounded border-dark-border text-premium-gold focus:ring-premium-gold accent-[#F5E77A]"
          aria-describedby={helpId}
        />
        <span className="text-sm font-semibold text-text-primary">Agrupar Envío</span>
      </label>
      <p id={helpId} className="mt-2 text-xs text-text-secondary leading-relaxed">
        Retrasa el envío de este pedido para poder agruparlo con futuras compras y ahorrar en
        gastos de envío. Podrás solicitar el envío cuando quieras desde &ldquo;Mis pedidos&rdquo;.{' '}
        <Link href="/envio-agrupado" className="text-premium-gold underline-offset-4 hover:underline">
          Más información
        </Link>
      </p>
      {groupedShipping && (
        <p className="mt-2 text-xs font-semibold text-premium-gold">
          Este pedido no se enviará todavía. Se pagará igualmente en su totalidad ahora; el envío
          quedará pendiente hasta que lo solicites.
        </p>
      )}
    </div>
  );

  return (
    <div className="max-w-6xl mx-auto">
      <div className="grid md:grid-cols-3 gap-8">
        {/* Form Section */}
        <div className="md:col-span-2">
          <div className="bg-dark-surface border border-dark-border rounded-lg shadow-elevated p-8">
            <form onSubmit={handleSubmit} className="space-y-6">
              {stockWarning && stockWarning.length > 0 && (
                <div className="p-4 bg-warning-bg border border-warning/30 rounded-lg">
                  <p className="text-warning font-semibold mb-1">Algunos productos ya no están disponibles</p>
                  <p className="text-warning text-sm">
                    Hemos eliminado de tu pedido: {stockWarning.join(', ')}. Revisa tu pedido antes de continuar.
                  </p>
                </div>
              )}
              {quantityWarning && quantityWarning.length > 0 && (
                <div role="alert" className="p-4 bg-warning-bg border border-warning/30 rounded-lg">
                  <p className="text-warning font-semibold mb-1">No hay stock suficiente para algunas cantidades</p>
                  <p className="text-warning text-sm">
                    Hemos ajustado a las unidades disponibles: {quantityWarning.join(', ')}. Revisa tu pedido antes de continuar.
                  </p>
                </div>
              )}

              {priceWarning && priceWarning.length > 0 && (
                <div className="p-4 bg-warning-bg border border-warning/30 rounded-lg" role="status" aria-live="polite">
                  <p className="text-warning font-semibold mb-1">Los precios de tu pedido se han actualizado</p>
                  <p className="text-warning text-sm">
                    Hemos actualizado el precio de: {priceWarning.join(', ')}. Revisa el total antes de continuar.
                  </p>
                </div>
              )}

              {error && (
                <div className="p-4 bg-danger-bg border border-danger/30 rounded-lg">
                  <p className="text-danger font-semibold">{error}</p>
                </div>
              )}

              {/* Personal Information */}
              <div>
                <h2 className="text-xl font-bold text-text-primary mb-4">
                  Información Personal
                </h2>

                <div className="space-y-4">
                  <div>
                    <label htmlFor="fullName" className="block text-sm font-semibold text-text-secondary mb-2">
                      Nombre Completo *
                    </label>
                    <input
                      type="text"
                      id="fullName"
                      name="fullName"
                      value={formData.fullName}
                      onChange={handleChange}
                      placeholder="Juan Pérez García"
                      className="w-full px-4 py-2 bg-dark-bgSecondary border border-dark-border text-text-primary placeholder-text-muted rounded-lg focus:ring-2 focus:ring-premium-gold focus:border-transparent outline-none transition"
                      required
                    />
                  </div>

                  <div>
                    <label htmlFor="email" className="block text-sm font-semibold text-text-secondary mb-2">
                      Email *
                    </label>
                    <input
                      type="email"
                      id="email"
                      name="email"
                      value={formData.email}
                      onChange={handleChange}
                      placeholder="tu@email.com"
                      className="w-full px-4 py-2 bg-dark-bgSecondary border border-dark-border text-text-primary placeholder-text-muted rounded-lg focus:ring-2 focus:ring-premium-gold focus:border-transparent outline-none transition"
                      required
                    />
                  </div>

                  <div>
                    <label htmlFor="phone" className="block text-sm font-semibold text-text-secondary mb-2">
                      Teléfono *
                    </label>
                    <input
                      type="tel"
                      id="phone"
                      name="phone"
                      value={formData.phone}
                      onChange={handleChange}
                      placeholder="+34 612 345 678"
                      className="w-full px-4 py-2 bg-dark-bgSecondary border border-dark-border text-text-primary placeholder-text-muted rounded-lg focus:ring-2 focus:ring-premium-gold focus:border-transparent outline-none transition"
                      required
                    />
                  </div>
                </div>
              </div>

              {/* Shipping Information */}
              <div>
                <h2 className="text-xl font-bold text-text-primary mb-4">
                  Dirección de Envío
                </h2>

                <div className="space-y-4">
                  <div>
                    <label htmlFor="shippingAddress" className="block text-sm font-semibold text-text-secondary mb-2">
                      Dirección *
                    </label>
                    <input
                      type="text"
                      id="shippingAddress"
                      name="shippingAddress"
                      value={formData.shippingAddress}
                      onChange={handleChange}
                      placeholder="Calle Principal 123, Apartamento 4B"
                      className="w-full px-4 py-2 bg-dark-bgSecondary border border-dark-border text-text-primary placeholder-text-muted rounded-lg focus:ring-2 focus:ring-premium-gold focus:border-transparent outline-none transition"
                      required
                    />
                  </div>

                  <div className="grid md:grid-cols-2 gap-4">
                    <div>
                      <label htmlFor="shippingPostalCode" className="block text-sm font-semibold text-text-secondary mb-2">
                        Código Postal * {postalCodeFilled && <span className="text-success">✓</span>}
                      </label>
                      <input
                        type="text"
                        id="shippingPostalCode"
                        name="shippingPostalCode"
                        value={formData.shippingPostalCode}
                        onChange={handleChange}
                        placeholder="28001"
                        maxLength={5}
                        className={`w-full px-4 py-2 bg-dark-bgSecondary border ${
                          postalCodeError ? 'border-error' : postalCodeFilled ? 'border-success' : 'border-dark-border'
                        } text-text-primary placeholder-text-muted rounded-lg focus:ring-2 focus:ring-premium-gold focus:border-transparent outline-none transition`}
                        required
                      />
                      {postalCodeError && (
                        <p className="text-error text-xs mt-2">{postalCodeError}</p>
                      )}
                      {postalCodeFilled && !postalCodeError && (
                        <p className="text-success text-xs mt-2">Código postal confirmado • Gastos de envío calculados</p>
                      )}
                    </div>

                    <div>
                      <label htmlFor="shippingCity" className="block text-sm font-semibold text-text-secondary mb-2">
                        Ciudad *
                      </label>
                      <input
                        type="text"
                        id="shippingCity"
                        name="shippingCity"
                        value={formData.shippingCity}
                        onChange={handleChange}
                        placeholder="Madrid"
                        className="w-full px-4 py-2 bg-dark-bgSecondary border border-dark-border text-text-primary placeholder-text-muted rounded-lg focus:ring-2 focus:ring-premium-gold focus:border-transparent outline-none transition"
                        required
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="shippingLocality" className="block text-sm font-semibold text-text-secondary mb-2">
                      Localidad *
                    </label>
                    <input
                      type="text"
                      id="shippingLocality"
                      name="shippingLocality"
                      value={formData.shippingLocality}
                      onChange={handleChange}
                      placeholder="Madrid"
                      className="w-full px-4 py-2 bg-dark-bgSecondary border border-dark-border text-text-primary placeholder-text-muted rounded-lg focus:ring-2 focus:ring-premium-gold focus:border-transparent outline-none transition"
                      required
                    />
                  </div>
                  <div>
                    <label htmlFor="shippingProvince" className="block text-sm font-semibold text-text-secondary mb-2">
                      Provincia *
                    </label>
                    <input
                      type="text"
                      id="shippingProvince"
                      name="shippingProvince"
                      value={formData.shippingProvince}
                      onChange={handleChange}
                      placeholder="Madrid"
                      className="w-full px-4 py-2 bg-dark-bgSecondary border border-dark-border text-text-primary placeholder-text-muted rounded-lg focus:ring-2 focus:ring-premium-gold focus:border-transparent outline-none transition"
                      required
                    />
                  </div>
                </div>
              </div>

              {/* "Agrupar Envío" — only offered to authenticated customers (guest checkout unaffected) */}
              {isAuthenticated && (
                <div className="md:hidden">
                  {renderGroupedShippingOption('grouped-shipping-help-mobile')}
                </div>
              )}

              {/* Pay Button */}
              <button
                type="submit"
                disabled={isProcessing || isValidatingStock || totalQuantity === 0}
                className="btn btn-primary w-full py-3 px-4 disabled:opacity-60"
              >
                {isValidatingStock
                  ? 'Comprobando disponibilidad...'
                  : isProcessing
                  ? 'Procesando...'
                  : `Pagar de forma segura ${loyaltyQuote ? loyaltyQuote.total : effectiveTotal.toFixed(2)}€`}
              </button>

              {/* Back Link */}
              <Link href="/" className="text-center block text-text-secondary hover:text-premium-gold transition-colors">
                ← Volver a la tienda
              </Link>
            </form>
          </div>
        </div>

        {/* Order Summary Section */}
        <div className="md:col-span-1 md:sticky md:top-20 self-start">
          <div className="bg-dark-surface border border-dark-border rounded-lg shadow-elevated p-8">
            <h2 className="text-xl font-bold text-text-primary mb-4">Resumen del Pedido</h2>

            <FreeShippingProgress
              state={freeShippingState}
              context="checkout"
              showBar={false}
              className="mb-4"
            />

            <div className="space-y-4 mb-6 max-h-96 overflow-auto">
              {items.map(item => {
                const finalPrice = item.product.discountPercentage
                  ? Number(item.product.price) * (1 - Number(item.product.discountPercentage) / 100)
                  : Number(item.product.price);
                const itemTotal = finalPrice * item.quantity;

                return (
                  <div key={item.product.id} className="flex justify-between text-sm">
                    <div>
                      <p className="font-semibold text-text-primary line-clamp-2">
                        {item.product.name}
                      </p>
                      {(item.product.id.endsWith('_live') || item.product.liveOpeningPrice != null) && (
                        <span className={`inline-block text-xs font-semibold px-2 py-0.5 rounded-full mb-1 ${
                          item.product.id.endsWith('_live')
                            ? 'bg-warning-bg text-warning'
                            : 'bg-premium-gold/15 text-premium-gold'
                        }`}>
                          {item.product.id.endsWith('_live') ? 'Apertura en Directo' : 'Sellado'}
                        </span>
                      )}
                      {(() => {
                        const state = getProductInventoryState({
                          stock: item.product.stock,
                          releaseDate: item.product.releaseDate,
                        });
                        return !state.isLowStock ? (
                          <p className={`text-xs font-semibold ${
                            state.isPreorder ? 'text-premium-gold' : 'text-text-secondary'
                          }`}>
                            {getProductStatusLabel(state)}
                          </p>
                        ) : null;
                      })()}
                      {item.product.isPreorder && item.product.releaseDate ? (
                        <p className="text-xs text-text-secondary">
                          Lanzamiento: {formatReleaseDate(item.product.releaseDate)}
                        </p>
                      ) : null}
                      <p className="text-text-secondary">x{item.quantity}</p>
                    </div>
                    <p className="font-semibold text-text-primary">
                      {itemTotal.toFixed(2)}€
                    </p>
                  </div>
                );
              })}
            </div>

            {items.some((i) => i.product.isPreorder) && (
              <div className="mb-4 rounded-lg border border-warning/30 bg-warning-bg p-3 text-xs text-warning space-y-2">
                <p className="font-bold">⚠️ Este pedido incluye productos en preventa.</p>
                <p>Al realizar la reserva, garantizas tu unidad antes del lanzamiento oficial. Los artículos serán enviados una vez estén disponibles y hayan sido recibidos por TCG Iberia de nuestros distribuidores.</p>
                <p>Si el pedido contiene productos en stock y productos en preventa, todo el pedido se enviará conjuntamente cuando los artículos en preventa estén disponibles. Las fechas de lanzamiento pueden variar por causas ajenas a TCG Iberia.</p>
              </div>
            )}

            <div className={`border-t border-dark-border pt-4 space-y-2 ${
              postalCodeFilled ? 'bg-success-bg/10 p-4 rounded-lg' : ''
            }`}>
              <div className="flex justify-between text-sm text-text-secondary">
                <span>Subtotal</span>
                <span className="font-semibold text-text-primary">{loyaltyQuote?.productGross ?? totalPrice.toFixed(2)}€</span>
              </div>
              {loyaltyQuote && Number(loyaltyQuote.discount) > 0 && (
                <div className="flex justify-between text-sm text-text-secondary">
                  <span>Descuento de puntos</span><span>-{loyaltyQuote.discount}€</span>
                </div>
              )}
              {loyaltyQuote && <p className="text-xs text-text-secondary">Productos: base {loyaltyQuote.net} € + IVA incluido {loyaltyQuote.vat} €.</p>}
              <div className={`flex justify-between text-sm ${
                groupedShipping ? 'text-premium-gold font-semibold' : postalCodeFilled ? 'text-success font-semibold' : 'text-text-secondary'
              }`}>
                <span>Envío {groupedShipping ? '(Agrupado)' : postalCodeFilled && '(Confirmado)'}</span>
                <span className={`font-semibold ${
                  groupedShipping ? 'text-premium-gold' : postalCodeFilled ? 'text-success' : 'text-text-primary'
                }`}>
                  {loyaltyQuote
                    ? (groupedShipping ? 'Gratis ahora' : Number(loyaltyQuote.shipping) === 0 ? 'Gratis' : `${loyaltyQuote.shipping}€`)
                    : groupedShipping
                    ? 'Gratis ahora'
                    : calculatedShippingCost === null
                    ? defaultShippingCost === 0
                      ? 'Gratis'
                      : `${defaultShippingCost.toFixed(2)}€`
                    : calculatedShippingCost === 0
                    ? 'Gratis'
                    : `${calculatedShippingCost.toFixed(2)}€`
                  }
                </span>
              </div>
              <div className="flex justify-between text-sm font-bold text-text-primary pt-2 border-t border-dark-border">
                <span>Total:</span>
                <span className="text-premium-gold text-sm">
                  {loyaltyQuote ? loyaltyQuote.total : effectiveTotal.toFixed(2)}€
                </span>
              </div>
            </div>

            {/* "Agrupar Envío" — only offered to authenticated customers (guest checkout unaffected) */}
            {isAuthenticated && (
              <div className="hidden md:block">
                {renderGroupedShippingOption('grouped-shipping-help-desktop')}
              </div>
            )}
          </div>

          {loyaltyInfo && (
            <section aria-labelledby="loyalty-checkout-title" className="mt-6 bg-dark-surface border border-dark-border rounded-lg shadow-elevated p-6">
              <h2 id="loyalty-checkout-title" className="text-lg font-bold text-text-primary mb-2">Recompensas</h2>
              <p className="text-sm text-text-secondary">Disponibles: {formatLoyaltyPoints(loyaltyInfo.available)} puntos · {loyaltyInfo.tier} (x{loyaltyInfo.multiplier})</p>
              {Number(loyaltyInfo.reserved) > 0 && <p className="text-sm text-text-secondary">Reservados en pagos pendientes: {formatLoyaltyPoints(loyaltyInfo.reserved)} puntos.</p>}
              <p className="mt-1 text-xs text-text-secondary">{loyaltyInfo.pointsPerEuro} puntos = 1 €. Mínimo canjeable: {loyaltyInfo.minimum} puntos.</p>

              <div className="mt-4 flex items-center gap-3">
                <input id="redeemLoyaltyPoints" type="checkbox" checked={redeemLoyaltyPoints}
                  onChange={(event) => setRedeemLoyaltyPoints(event.target.checked)}
                  className="h-4 w-4" />
                <label htmlFor="redeemLoyaltyPoints" className="text-sm text-text-primary">Canjear mis puntos en este pedido</label>
              </div>
              {redeemLoyaltyPoints && loyaltyQuote && (Number(loyaltyQuote.pointsToRedeem) > 0
                ? <p className="mt-2 text-sm text-text-primary">
                    Se canjearán {formatLoyaltyPoints(loyaltyQuote.pointsToRedeem)} puntos (descuento de {loyaltyQuote.discount} €).
                    {Number(loyaltyQuote.pointsToRedeem) < Number(loyaltyInfo.available) && ' 20% de descuento máximo aplicado.'}
                  </p>
                : <p className="mt-2 text-sm text-text-secondary">Este pedido no permite canjear puntos.</p>)}

              {loyaltyQuote && (
                <div className="mt-4 border-t border-dark-border pt-4 space-y-2">
                  <p className="text-sm text-text-primary">
                    Ganarás <span className="font-semibold text-premium-gold">{formatLoyaltyPoints(loyaltyQuote.earnedPoints)} puntos</span> si completas este pedido ({loyaltyQuote.tier}, x{loyaltyQuote.multiplier}).
                  </p>
                  <p className="text-xs text-text-secondary">
                    Los puntos se calculan sobre el importe total del pedido, con IVA y envío incluidos, sin restar el descuento por puntos canjeados. Se aplica el multiplicador de tu nivel y se eliminan los decimales al final.
                  </p>
                  {loyaltyQuote.nextTier && loyaltyQuote.remainingAfterOrder !== null
                    ? <p className="text-sm text-text-secondary">
                        {loyaltyQuote.remainingAfterOrder === '0.00'
                          ? `Con este pedido alcanzarás el gasto necesario para ${loyaltyQuote.nextTier}.`
                          : `Te quedarían ${loyaltyQuote.remainingAfterOrder} € de gasto para subir a ${loyaltyQuote.nextTier}.`}
                      </p>
                    : <p className="text-sm text-text-secondary">Has alcanzado el nivel máximo.</p>}
                </div>
              )}

              <div className="mt-4">
                <LoyaltyTierProgress tiers={loyaltyInfo.tiers} currentTier={loyaltyInfo.tier} progress={loyaltyInfo.progress} />
              </div>
              {loyaltyError && <p role="alert" className="mt-2 text-sm text-danger">{loyaltyError}</p>}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
