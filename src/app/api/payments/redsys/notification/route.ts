/**
 * POST /api/payments/redsys/notification
 *
 * Receives server-to-server payment notifications from Redsys.
 *
 * This endpoint is critical for payment confirmation. It:
 * 1. Parses the Redsys notification
 * 2. Verifies the signature (MANDATORY)
 * 3. Validates order and amount
 * 4. Updates order payment status
 * 5. Triggers post-payment business logic (stock, emails, analytics)
 * 6. Handles idempotency (duplicate notifications)
 *
 * Request format: application/x-www-form-urlencoded or multipart/form-data
 * {
 *   Ds_SignatureVersion: "HMAC_SHA256_V1",
 *   Ds_MerchantParameters: "<base64>",
 *   Ds_Signature: "<base64>"
 * }
 */

import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { captureServerError } from '@/lib/observability/sentry';
import {
  parseRedsysNotificationPayload,
  decodeRedsysMerchantParameters,
  extractRedsysOrderNumber,
  extractRedsysResponseCode,
  extractRedsysTransactionReference,
  extractRedsysAuthCode,
  extractRedsysAmount,
  extractRedsysCurrency,
} from '@/lib/payments/redsys/parseNotification';
import {
  verifySignature,
} from '@/lib/payments/redsys/signature';
import {
  isRedsysResponseSuccess,
  isRedsysResponseCancelled,
} from '@/lib/payments/redsys/types';
import {
  handlePaymentSuccess,
  handlePaymentFailure,
  verifyPaymentAmount,
} from '@/lib/payments/paymentService';
import {
  handleShipmentPaymentSuccess,
  handleShipmentPaymentFailure,
  verifyShipmentPaymentAmount,
} from '@/lib/payments/shipmentPaymentService';
import { processPartyParticipationPayment } from '@/lib/parties/payment';

export async function POST(request: NextRequest) {
  try {
    // Parse request body
    const formData = await request.formData();
    const body: Record<string, unknown> = {};
    for (const [key, value] of formData.entries()) {
      body[key] = value;
    }

    // Parse Redsys notification payload
    let notification;
    try {
      notification = parseRedsysNotificationPayload(body);
    } catch (error) {
      console.error('Failed to parse Redsys notification:', error);
      return NextResponse.json(
        { error: 'Invalid notification format' },
        { status: 400 }
      );
    }

    // Decode merchant parameters
    let params;
    try {
      params = decodeRedsysMerchantParameters(notification.Ds_MerchantParameters);
    } catch (error) {
      console.error('Failed to decode Redsys merchant parameters:', error);
      captureServerError({
        error,
        module: 'redsys_notification_decode',
        extra: {
          notification,
        },
      });
      return NextResponse.json(
        { error: 'Failed to decode parameters' },
        { status: 400 }
      );
    }

    // Extract order number
    let redsysOrderId;
    try {
      redsysOrderId = extractRedsysOrderNumber(params);
    } catch (error) {
      console.error('Failed to extract order number:', error);
      return NextResponse.json(
        { error: 'Missing order number' },
        { status: 400 }
      );
    }

    // Extract response code
    let responseCode;
    try {
      responseCode = extractRedsysResponseCode(params);
    } catch (error) {
      console.error('Failed to extract response code:', error);
      return NextResponse.json(
        { error: 'Missing response code' },
        { status: 400 }
      );
    }

    // Verify signature (CRITICAL)
    const isSignatureValid = verifySignature(
      notification.Ds_MerchantParameters,
      notification.Ds_Signature,
      redsysOrderId
    );

    if (!isSignatureValid) {
      console.error('Redsys signature verification failed', {
        redsysOrderId,
      });

      captureServerError({
        error: new Error('Redsys signature verification failed'),
        module: 'redsys_notification_signature',
        extra: {
          redsysOrderId,
          responseCode,
        },
      });

      // Return 200 OK to Redsys even though we rejected it (idempotency)
      // but log the error for investigation
      return NextResponse.json(
        { received: true },
        { status: 200 }
      );
    }

    const partyPaymentResult = await processPartyParticipationPayment(
      redsysOrderId,
      responseCode,
      params,
      request,
    );
    if (partyPaymentResult) {
      return NextResponse.json({ received: true, ...partyPaymentResult });
    }

    // Find order by redsysOrderId
    const order = await db.order.findFirst({
      where: { redsysOrderId },
      select: {
        id: true,
        orderNumber: true,
        email: true,
        totalAmount: true,
        paymentStatus: true,
        loyaltyPurchase: { select: { id: true } },
      },
    });

    if (!order) {
      // Not a regular order payment — check whether it's a grouped-shipment fee payment
      // (see /api/user/shipments/request, which reuses this same notification endpoint).
      const shipment = await db.shipment.findFirst({
        where: { redsysOrderId },
        select: { id: true, shipmentNumber: true, shippingCost: true, paymentStatus: true },
      });

      if (!shipment) {
        console.error('Order/Shipment not found', { redsysOrderId });

        captureServerError({
          error: new Error('Order/Shipment not found for Redsys notification'),
          module: 'redsys_notification_order_lookup',
          extra: {
            redsysOrderId,
            responseCode,
          },
        });

        // Return 200 OK to Redsys (acknowledge receipt) but don't process
        return NextResponse.json(
          { received: true },
          { status: 200 }
        );
      }

      const shipmentPaymentAmount = extractRedsysAmount(params);
      const shipmentTransactionId = extractRedsysTransactionReference(params);
      const shipmentAuthCode = extractRedsysAuthCode(params);

      try {
        verifyShipmentPaymentAmount(shipment, shipmentPaymentAmount);
      } catch (error) {
        captureServerError({
          error,
          module: 'redsys_notification_shipment_amount_verify',
          extra: { shipmentId: shipment.id, redsysOrderId, responseCode },
        });
        await handleShipmentPaymentFailure({
          shipmentId: shipment.id,
          shipmentNumber: shipment.shipmentNumber,
          reason: 'Amount mismatch',
        });
        return NextResponse.json({ received: true }, { status: 200 });
      }

      try {
        if (isRedsysResponseSuccess(responseCode)) {
          await handleShipmentPaymentSuccess({
            shipmentId: shipment.id,
            shipmentNumber: shipment.shipmentNumber,
            paymentAmount: shipmentPaymentAmount,
            paymentCurrency: extractRedsysCurrency(params),
            transactionId: shipmentTransactionId,
          });
        } else {
          await handleShipmentPaymentFailure({
            shipmentId: shipment.id,
            shipmentNumber: shipment.shipmentNumber,
            reason: isRedsysResponseCancelled(responseCode)
              ? 'User cancelled payment'
              : `Payment declined: ${responseCode}`,
          });
        }

        await db.shipment.update({
          where: { id: shipment.id },
          data: {
            redsysTransactionId: shipmentTransactionId,
            redsysResponseCode: responseCode,
            redsysAuthCode: shipmentAuthCode,
          },
        });
      } catch (error) {
        captureServerError({
          error,
          module: 'redsys_notification_shipment_payment_handler',
          extra: { shipmentId: shipment.id, redsysOrderId, responseCode },
        });
      }

      return NextResponse.json({ received: true }, { status: 200 });
    }

    // A loyalty order already expired (points released) must not be confirmed late:
    // the points may have been reused. Flag it for a manual refund instead.
    if (order.loyaltyPurchase && order.paymentStatus === 'PAYMENT_FAILED' && isRedsysResponseSuccess(responseCode)) {
      captureServerError({
        error: new Error('Successful Redsys payment received for an expired loyalty order'),
        module: 'redsys_notification_late_loyalty_success',
        extra: { orderId: order.id, orderNumber: order.orderNumber, redsysOrderId, responseCode },
      });
      return NextResponse.json({ received: true }, { status: 200 });
    }

    // A late failure/cancel notification must not override an already-paid order
    if (order.paymentStatus === 'PAID' && !isRedsysResponseSuccess(responseCode)) {
      return NextResponse.json({ received: true }, { status: 200 });
    }

    // Extract payment details from Redsys response
    const paymentAmount = extractRedsysAmount(params);
    const paymentCurrency = extractRedsysCurrency(params);
    const transactionId = extractRedsysTransactionReference(params);
    const authCode = extractRedsysAuthCode(params);

    // Verify payment amount matches order
    try {
      verifyPaymentAmount(order, paymentAmount, paymentCurrency);
      if (order.loyaltyPurchase && !order.totalAmount.times(100).equals(paymentAmount)) {
        throw new Error('Loyalty payment must match the order amount exactly');
      }
    } catch (error) {
      console.error('Payment amount verification failed:', error);

      captureServerError({
        error,
        module: 'redsys_notification_amount_verify',
        extra: {
          orderId: order.id,
          orderNumber: order.orderNumber,
          redsysOrderId,
          responseCode,
        },
      });

      // An amount mismatch is not proof that a loyalty payment failed.
      if (order.loyaltyPurchase) {
        return NextResponse.json({ error: 'Payment requires reconciliation' }, { status: 500 });
      }

      // Mark order as failed due to amount mismatch
      await handlePaymentFailure({
        orderId: order.id,
        orderNumber: order.orderNumber,
        reason: 'Amount mismatch',
      });

      return NextResponse.json(
        { received: true },
        { status: 200 }
      );
    }

    // Handle payment result based on response code
    if (isRedsysResponseSuccess(responseCode)) {
      // Payment succeeded
      try {
        await handlePaymentSuccess({
          orderId: order.id,
          orderNumber: order.orderNumber,
          paymentAmount,
          paymentCurrency,
          transactionId,
        });

        // Update order with Redsys transaction details
        await db.order.updateMany({
          where: { id: order.id, paymentStatus: 'PAID' },
          data: {
            redsysTransactionId: transactionId || null,
            redsysResponseCode: responseCode,
            redsysAuthCode: authCode,
          },
        });
      } catch (error) {
        console.error('Payment success handler failed:', error);

        captureServerError({
          error,
          module: 'redsys_notification_payment_success',
          extra: {
            orderId: order.id,
            orderNumber: order.orderNumber,
            redsysOrderId,
            responseCode,
          },
        });

        // Non-2xx so Redsys retries; the handler is idempotent
        return NextResponse.json(
          { error: 'Payment processing failed' },
          { status: 500 }
        );
      }
    } else if (isRedsysResponseCancelled(responseCode)) {
      // Payment cancelled by user
      try {
        await handlePaymentFailure({
          orderId: order.id,
          orderNumber: order.orderNumber,
          reason: 'User cancelled payment',
        });

        // Update order with Redsys details
        await db.order.updateMany({
          where: { id: order.id, paymentStatus: 'PAYMENT_FAILED' },
          data: {
            redsysTransactionId: transactionId || null,
            redsysResponseCode: responseCode,
            paymentStatus: 'CANCELLED',
          },
        });
      } catch (error) {
        console.error('Payment cancellation handler failed:', error);

        captureServerError({
          error,
          module: 'redsys_notification_payment_cancelled',
          extra: {
            orderId: order.id,
            orderNumber: order.orderNumber,
            redsysOrderId,
            responseCode,
          },
        });
        if (order.loyaltyPurchase) return NextResponse.json({ error: 'Payment processing failed' }, { status: 500 });
      }
    } else {
      // Payment declined/error
      try {
        await handlePaymentFailure({
          orderId: order.id,
          orderNumber: order.orderNumber,
          reason: `Payment declined: ${responseCode}`,
        });

        // Update order with Redsys details
        await db.order.updateMany({
          where: { id: order.id, paymentStatus: 'PAYMENT_FAILED' },
          data: {
            redsysTransactionId: transactionId || null,
            redsysResponseCode: responseCode,
            redsysAuthCode: authCode,
          },
        });
      } catch (error) {
        console.error('Payment failure handler failed:', error);

        captureServerError({
          error,
          module: 'redsys_notification_payment_declined',
          extra: {
            orderId: order.id,
            orderNumber: order.orderNumber,
            redsysOrderId,
            responseCode,
          },
        });
        if (order.loyaltyPurchase) return NextResponse.json({ error: 'Payment processing failed' }, { status: 500 });
      }
    }

    // Return 200 OK to Redsys to acknowledge receipt
    return NextResponse.json(
      { received: true },
      { status: 200 }
    );
  } catch (error) {
    console.error('Redsys notification handler error:', error);

    captureServerError({
      error,
      module: 'redsys_notification_handler',
    });

    // Non-2xx so Redsys retries; the handlers are idempotent
    return NextResponse.json(
      { error: 'Notification processing failed' },
      { status: 500 }
    );
  }
}

// Mark this route to use Node.js runtime (required for crypto operations)
export const runtime = 'nodejs';
