/**
 * POST /api/payments/redsys/create
 *
 * Creates a Redsys payment for an order.
 *
 * Request body:
 * {
 *   items: CheckoutItem[],
 *   customerData: CustomerData
 * }
 *
 * Response:
 * {
 *   Ds_MerchantParameters: string (base64url encoded),
 *   Ds_Signature: string (base64url encoded),
 *   Ds_SignatureVersion: string,
 *   Ds_MerchantCode: string,
 *   Ds_Terminal: string,
 *   url: string (Redsys payment form URL)
 * }
 */

import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { Prisma } from '@prisma/client';
import { auth } from '@/lib/auth';
import { captureServerError } from '@/lib/observability/sentry';
import { calculateSubtotal } from '@/lib/shipping/free-shipping';
import { resolveShippingCost } from '@/lib/shipping/resolve-shipping-cost';
import { SHIPPING_CONFIG } from '@/lib/shipping/config';
import { isOrderItemSnapshot } from '@/lib/orders/items';
import { priceOrderItems, toShippingItems } from '@/lib/orders/pricing';
import { RETRIABLE_PAYMENT_STATUSES } from '@/lib/orders/retry';
import { calculateTaxExclusiveProducts } from '@/lib/loyalty/calculations';
import { isLoyaltyCheckoutEnabled } from '@/lib/loyalty/local-preview';
import { lockAccount, LoyaltyOperationError } from '@/lib/loyalty/ledger';
import { releaseRedemption, reserveRedemption } from '@/lib/loyalty/redemption';
import { getRedsysConfig, getRedsysApiUrl } from '@/lib/payments/redsys/config';
import { nextRedsysOrderId } from '@/lib/payments/redsys/orderId';
import {
  generateSignature,
  toBase64,
} from '@/lib/payments/redsys/signature';
import {
  RedsysMerchantParameters,
} from '@/lib/payments/redsys/types';

// The order transaction performs many sequential round-trips (loyalty locks, superseding
// previous attempts, sequence upsert, redemption reservation). Prisma's 5s default expires
// under pooler latency/lock contention, surfacing "Transaction not found" mid-checkout.
const CHECKOUT_TX_OPTIONS = { maxWait: 10_000, timeout: 20_000 } as const;

interface CheckoutItem {
  id: string;
  name: string;
  quantity: number;
  price: number;
  discountPercentage?: number;
  imageUrl?: string;
  releaseDate?: string | null;
  isPreorder?: boolean;
}

interface CustomerData {
  fullName: string;
  email: string;
  phone: string;
  shippingAddress: string;
  shippingPostalCode: string;
  shippingCity: string;
  shippingLocality: string;
  shippingProvince: string;
}

interface CreateRedsysPaymentRequest {
  items: CheckoutItem[];
  customerData?: CustomerData;
  /** "Agrupar Envío" checkbox — only honored for authenticated customers (see POST handler). */
  groupedShipping?: boolean;
  /** Client-persisted cart id. When an open (unpaid) order already exists for this cart,
   * it's updated in place instead of creating a duplicate — covers failed/abandoned
   * payment retries and "added more items, retry" without ever stacking new orders. */
  cartId?: string;
  loyaltyPoints?: string;
  loyaltyExpectedTotal?: string;
}

export async function POST(request: NextRequest) {
  let customerEmail: string | undefined;

  try {
    const body = (await request.json()) as CreateRedsysPaymentRequest;
    const { items, customerData } = body;
    customerEmail = customerData?.email;

    // Never trust the client flag alone: grouped shipping requires an authenticated
    // session. Guests (and any tampered request) silently fall back to immediate shipping.
    const session = await auth();
    const isAuthenticated = Boolean(session?.user?.id);
    if (body.loyaltyPoints !== undefined && (typeof body.loyaltyPoints !== 'string' || !/^\d+(?:\.\d{1,2})?$/.test(body.loyaltyPoints))) {
      return NextResponse.json({ error: 'Cantidad de puntos inválida.' }, { status: 400 });
    }
    const requestedPoints = new Prisma.Decimal(body.loyaltyPoints ?? '0');
    if (requestedPoints.greaterThan(0) && (typeof body.loyaltyExpectedTotal !== 'string' || !/^\d+\.\d{2}$/.test(body.loyaltyExpectedTotal))) {
      return NextResponse.json({ error: 'Actualiza el resumen del canje antes de pagar.' }, { status: 400 });
    }
    if (requestedPoints.greaterThan(0) && (!isAuthenticated || !isLoyaltyCheckoutEnabled())) {
      return NextResponse.json({ error: 'El canje no está disponible.' }, { status: 400 });
    }
    const groupedShipping = Boolean(body.groupedShipping) && isAuthenticated;

    if (!items || items.length === 0) {
      return NextResponse.json(
        { error: 'No items in cart' },
        { status: 400 }
      );
    }

    if (!items.every(isOrderItemSnapshot)) {
      return NextResponse.json(
        { error: 'Invalid checkout items' },
        { status: 400 }
      );
    }

    if (!customerData) {
      return NextResponse.json(
        { error: 'Customer data is required' },
        { status: 400 }
      );
    }

    // Client prices are never trusted: price and discount come from the database.
    const priced = await priceOrderItems(items);
    if (!priced.ok) {
      return NextResponse.json({ error: priced.error }, { status: 400 });
    }
    const { items: pricedItems, products } = priced;

    // Calculate totals with zone-aware shipping (Canary Islands, Baleares, etc.)
    const subtotal = calculateSubtotal(
      pricedItems.map((item) => ({
        price: item.price,
        quantity: item.quantity,
        discountPercentage: item.discountPercentage,
      }))
    );

    const shippingItems = toShippingItems(pricedItems, products);

    // Grouped shipping ('Agrupar Envío'): the customer explicitly defers this order's
    // shipment, so no shipping fee is collected now. The fee is computed once — from the
    // combined merchandise value of whichever orders end up in the consolidated shipment —
    // and collected via a single payment when the customer requests shipment later
    // (see /api/user/shipments/request). This guarantees the customer is never charged
    // shipping twice, without requiring any refund capability.
    const shippingCost = groupedShipping
      ? 0
      : resolveShippingCost(
          shippingItems,
          customerData.shippingPostalCode,
          subtotal,
          SHIPPING_CONFIG.freeShippingThreshold
        );
    const totalAmount = subtotal + shippingCost;
    const totalAmountCents = Math.round(totalAmount * 100);

    // Get Redsys configuration
    const config = getRedsysConfig();

    // Generate order number (customer-facing); reused across retries of the same cart.
    const generateOrderNumber = async (tx: Prisma.TransactionClient): Promise<string> => {
      const sequence = await tx.sequence.upsert({
        where: { name: 'ORDER' },
        create: { name: 'ORDER', value: 1 },
        update: { value: { increment: 1 } },
      });

      const timestamp = new Date()
        .toISOString()
        .slice(0, 10)
        .replace(/-/g, '');
      const sequenceStr = String(sequence.value).padStart(6, '0');
      return `TCG-${timestamp}-${sequenceStr}`;
    };

    const redsysOrderId = await nextRedsysOrderId();
    const normalizedEmail = customerData.email.toLowerCase();
    const cartId = typeof body.cartId === 'string' && body.cartId.length > 0 ? body.cartId : null;

    // Create or reuse the order with PENDING_PAYMENT status
    const order = await db.$transaction(async (tx) => {
      // Prefer the authenticated session's user id, but verify it still exists (a JWT
      // session can outlive its User row, e.g. after a DB reset/account deletion) to
      // avoid a foreign key violation; fall back to matching by email otherwise.
      const sessionUserId = session?.user?.id
        ? (await tx.user.findUnique({ where: { id: session.user.id }, select: { id: true } }))?.id
        : undefined;
      if (isLoyaltyCheckoutEnabled() && sessionUserId) {
        await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "LoyaltyProgramConfig" WHERE "id" = 'default' FOR SHARE`);
      }
      const loyaltyConfig = isLoyaltyCheckoutEnabled() && sessionUserId
        ? await tx.loyaltyProgramConfig.findUniqueOrThrow({ where: { id: 'default' }, select: { enabled: true } }) : null;
      const loyaltyEnabled = Boolean(loyaltyConfig?.enabled && sessionUserId);
      if (!loyaltyEnabled && requestedPoints.greaterThan(0)) throw new LoyaltyOperationError('El canje no está disponible.');
      if (loyaltyEnabled && sessionUserId) {
        await lockAccount(tx, sessionUserId);
        if (cartId) {
          // A new attempt supersedes any earlier unpaid attempt for this cart, so the
          // customer can retry immediately after a failed or abandoned Redsys payment.
          const superseded = await tx.order.findMany({
            where: {
              cartId,
              paymentStatus: 'PENDING_PAYMENT',
              loyaltyPurchase: { userId: sessionUserId },
            },
            select: { id: true },
          });
          for (const previousOrder of superseded) {
            await tx.order.update({
              where: { id: previousOrder.id },
              data: { paymentStatus: 'PAYMENT_FAILED', status: 'FAILED' },
            });
            const hasRedemption = await tx.loyaltyRedemption.findUnique({
              where: { orderId: previousOrder.id },
              select: { id: true },
            });
            if (hasRedemption) await releaseRedemption(tx, previousOrder.id, new Date());
          }
        }
      }
      const linkedUserId = sessionUserId
        ?? (customerEmail
          ? (await tx.user.findUnique({ where: { email: customerEmail }, select: { id: true } }))?.id
          : null);

      // Retry/resume support: if this cart already has an open (unpaid) order owned by
      // the same customer, update it in place instead of creating a duplicate — this is
      // what makes failed-payment retries, abandoned-checkout retries, and "added more
      // items then retried" all land on the SAME order instead of stacking new ones.
      const existingOrder = cartId && !loyaltyEnabled
        ? await tx.order.findFirst({
            where: {
              cartId,
              email: normalizedEmail,
              userId: linkedUserId ?? null,
              paymentStatus: { in: [...RETRIABLE_PAYMENT_STATUSES] },
              loyaltyPurchase: { is: null },
            },
            select: { id: true },
          })
        : null;

      const sharedData = {
        redsysOrderId,
        paymentProvider: 'redsys',
        paymentStatus: 'PENDING_PAYMENT' as const,
        userId: linkedUserId ?? null,
        fullName: customerData.fullName,
        email: normalizedEmail,
        phone: customerData.phone,
        shippingAddress: customerData.shippingAddress,
        shippingPostalCode: customerData.shippingPostalCode,
        shippingCity: customerData.shippingCity,
        shippingLocality: customerData.shippingLocality,
        shippingProvince: customerData.shippingProvince,
        totalAmount: String(totalAmount),
        status: 'PROCESSING' as const,
        shippingMode: groupedShipping ? ('GROUPED' as const) : ('IMMEDIATE' as const),
        items: pricedItems as unknown as Prisma.InputJsonValue,
        // Clear any stale attempt data left over from a previous failed/abandoned try.
        redsysTransactionId: null,
        redsysResponseCode: null,
        redsysAuthCode: null,
        paymentAmount: null,
        paymentPaidAt: null,
      };

      if (existingOrder) {
        return tx.order.update({
          where: { id: existingOrder.id },
          data: sharedData,
          select: {
            id: true,
            orderNumber: true,
            redsysOrderId: true,
            totalAmount: true,
            email: true,
          },
        });
      }

      const orderNumber = await generateOrderNumber(tx);
      const created = await tx.order.create({
        data: { ...sharedData, orderNumber, cartId },
        select: {
          id: true,
          orderNumber: true,
          redsysOrderId: true,
          totalAmount: true,
          email: true,
        },
      });
      if (!loyaltyEnabled || !sessionUserId) return created;
      const shippingGross = new Prisma.Decimal(shippingCost).toDecimalPlaces(2);
      const originalTotal = new Prisma.Decimal(totalAmountCents).dividedBy(100);
      const productGross = originalTotal.minus(shippingGross);
      if (productGross.lessThan(0) || originalTotal.lessThan('0.01')) {
        throw new LoyaltyOperationError('Importe del pedido inválido.');
      }
      const reservation = requestedPoints.greaterThan(0) ? await reserveRedemption(tx, {
        userId: sessionUserId,
        orderId: created.id,
        points: requestedPoints.toString(),
        eligibleSubtotalGross: productGross.toString(),
        eligibleSubtotalNet: calculateTaxExclusiveProducts(productGross, '0.21').toString(),
        paymentLimitGross: originalTotal.minus('0.01').toString(),
        taxRate: '0.21',
        now: new Date(),
      }) : null;
      const discount = reservation?.discountGross ?? new Prisma.Decimal(0);
      if (reservation && !originalTotal.minus(discount).equals(body.loyaltyExpectedTotal!)) {
        throw new LoyaltyOperationError('El importe ha cambiado. Revisa el resumen antes de pagar.');
      }
      await tx.loyaltyPurchase.create({
        data: {
          orderId: created.id,
          userId: sessionUserId,
          productGross: productGross.minus(discount),
          eligibleSpend: calculateTaxExclusiveProducts(productGross.minus(discount), '0.21'),
          shippingGross,
        },
      });
      return tx.order.update({
        where: { id: created.id },
        data: { totalAmount: originalTotal.minus(discount) },
        select: { id: true, orderNumber: true, redsysOrderId: true, totalAmount: true, email: true },
      });
    }, CHECKOUT_TX_OPTIONS);

    const orderNumber = order.orderNumber;

    // Get origin for redirect URLs (browser redirects can stay on localhost in dev)
    const origin = request.headers.get('origin') || process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000';

    // Server-to-server notification URL: must be publicly reachable by Redsys.
    // In local dev, localhost is not reachable from Redsys - use REDSYS_NOTIFICATION_URL
    // (e.g. an ngrok tunnel) to override it while keeping URLOK/URLKO on localhost.
    const notificationUrl =
      process.env.REDSYS_NOTIFICATION_URL || `${origin}/api/payments/redsys/notification`;

    // Build Redsys merchant parameters (using official uppercase field names)
    const merchantParams: RedsysMerchantParameters = {
      DS_MERCHANT_AMOUNT: order.totalAmount.times(100).toFixed(0),
      DS_MERCHANT_CURRENCY: '978', // EUR
      DS_MERCHANT_ORDER: redsysOrderId,
      DS_MERCHANT_MERCHANTCODE: config.merchantCode,
      DS_MERCHANT_TERMINAL: config.terminal,
      DS_MERCHANT_TRANSACTIONTYPE: '0', // 0 = Authorization
      DS_MERCHANT_MERCHANTURL: notificationUrl,
      DS_MERCHANT_URLOK: `${origin}/checkout/payment/success?order=${orderNumber}`,
      DS_MERCHANT_URLKO: `${origin}/checkout/payment/error?order=${orderNumber}`,
      DS_MERCHANT_CONSUMERLANGUAGE: '1', // 1 = Spanish
    };

    // Log payment details (safe: no sensitive keys)
    console.log('[REDSYS] Order ID:', redsysOrderId);
    console.log('[REDSYS] Amount (cents):', merchantParams.DS_MERCHANT_AMOUNT);
    console.log('[REDSYS] Notification URL:', notificationUrl);
    console.log('[REDSYS] Merchant Parameters:', merchantParams);

    // Encode merchant parameters as standard Base64 (Redsys does NOT use Base64URL)
    const merchantParametersJson = JSON.stringify(merchantParams);
    console.log('[REDSYS DEBUG] Merchant Parameters JSON:', merchantParametersJson);

    const merchantParametersBase64 = toBase64(merchantParametersJson);
    console.log('[REDSYS] Base64 Parameters:', merchantParametersBase64);

    // Generate signature using HMAC_SHA256_V1 (official Redsys algorithm)
    const signature = generateSignature(merchantParametersBase64, redsysOrderId);
    console.log('[REDSYS] Generated Signature:', signature);

    return NextResponse.json({
      Ds_MerchantParameters: merchantParametersBase64,
      Ds_Signature: signature,
      Ds_SignatureVersion: 'HMAC_SHA256_V1',
      Ds_MerchantCode: config.merchantCode,
      Ds_Terminal: config.terminal,
      url: getRedsysApiUrl(),
      orderNumber: order.orderNumber,
      redsysOrderId: order.redsysOrderId,
    });
  } catch (error: unknown) {
    if (error instanceof LoyaltyOperationError) return NextResponse.json({ error: error.message }, { status: 400 });
    console.error('[REDSYS] Payment creation error:', error);
    captureServerError({
      error,
      module: 'redsys_create_payment',
      request,
      userEmail: customerEmail,
    });

    return NextResponse.json(
      { error: 'No se pudo iniciar el pago. Por favor, inténtalo de nuevo en unos segundos.' },
      { status: 500 }
    );
  }
}
