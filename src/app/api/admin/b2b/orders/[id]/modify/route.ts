/**
 * POST /api/admin/b2b/orders/[id]/modify
 *
 * Replaces the product lines and shipping cost of a PENDING / ACCEPTED order
 * that has no invoice and whose fulfilment has not started. The order is
 * re-priced server-side. Issued proformas / quotations are NOT changed: call
 * POST /api/admin/b2b/orders/[id]/resend-documents afterwards.
 * Body: { items: [{ productId, quantity, discountPercent? }], shippingCost?: number }
 */

import { NextRequest, NextResponse } from 'next/server';
import { getAdminActor, isAdminAuthenticated } from '@/lib/b2b/admin-auth';
import { getAdminB2bOrderDetail, modifyB2bOrder } from '@/lib/b2b/orders';
import { b2bErrorResponse, readJsonBody } from '@/lib/b2b/errors';

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(request: NextRequest, context: RouteContext) {
  if (!isAdminAuthenticated(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { id } = await context.params;
  const body = await readJsonBody(request);

  try {
    await modifyB2bOrder({
      orderId: id,
      actor: getAdminActor(),
      rawItems: body.items,
      rawShippingCost: body.shippingCost,
    });
    return NextResponse.json({ success: true, order: await getAdminB2bOrderDetail(id) });
  } catch (err) {
    return b2bErrorResponse(err, 'admin_modify_order', { orderId: id });
  }
}
