/**
 * GET /api/user/loyalty/product-points?productId=...
 *
 * Personalized points estimate for the signed-in customer's current tier.
 * Anonymous visitors get the default-tier estimate rendered with the product
 * page, so this endpoint requires a customer session. B2B sessions never
 * receive an estimate. Responses are private and never cached.
 */

import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { db } from '@/lib/db';
import { getB2bSessionFromRequest } from '@/lib/b2b/session';
import { isLoyaltyCheckoutEnabled } from '@/lib/loyalty/local-preview';
import { getProductPointsEstimate } from '@/lib/loyalty/product-points';
import { captureServerError } from '@/lib/observability/sentry';

const PRIVATE = { 'Cache-Control': 'private, no-store' };

function json(body: Record<string, unknown>, status = 200) {
  return NextResponse.json(body, { status, headers: PRIVATE });
}

export async function GET(request: NextRequest) {
  if (!isLoyaltyCheckoutEnabled()) return json({ error: 'No disponible.' }, 404);

  const productId = request.nextUrl.searchParams.get('productId');
  if (!productId || productId.length > 100) return json({ error: 'Producto inválido.' }, 400);

  try {
    if (await getB2bSessionFromRequest(request)) return json({ error: 'No disponible.' }, 403);

    const session = await auth();
    if (!session?.user?.id) return json({ error: 'No autorizado.' }, 401);

    const product = await db.product.findUnique({
      where: { id: productId },
      select: { visible: true, price: true, liveOpeningPrice: true, discountPercentage: true },
    });
    if (!product || !product.visible) return json({ error: 'Producto no encontrado.' }, 404);

    const estimate = await getProductPointsEstimate(
      {
        price: parseFloat(product.price.toString()),
        liveOpeningPrice: product.liveOpeningPrice != null ? parseFloat(product.liveOpeningPrice.toString()) : null,
        discountPercentage: product.discountPercentage != null ? parseFloat(product.discountPercentage.toString()) : null,
      },
      session.user.id,
    );
    if (!estimate) return json({ error: 'No disponible.' }, 404);
    return json({ estimate: { ...estimate } });
  } catch (error) {
    captureServerError({ error, module: 'loyalty_product_points', request });
    return json({ error: 'No se pudieron calcular los puntos.' }, 500);
  }
}
