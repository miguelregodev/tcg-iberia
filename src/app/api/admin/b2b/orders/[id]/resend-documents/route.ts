/**
 * POST /api/admin/b2b/orders/[id]/resend-documents
 *
 * Supersedes the active proforma and quotation of an open order, issues new
 * ones with the current lines and totals, and emails both to the customer
 * (unless notifyCustomer is false). Each document reports its own outcome.
 * Body (optional): { notifyCustomer?: boolean = true }
 */

import { NextRequest, NextResponse } from 'next/server';
import { getAdminActor, isAdminAuthenticated } from '@/lib/b2b/admin-auth';
import { resendB2bOrderDocuments } from '@/lib/b2b/documents';
import { getAdminB2bOrderDetail, resolveB2bOrderUrl } from '@/lib/b2b/orders';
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
    const documents = await resendB2bOrderDocuments({
      orderId: id,
      actor: getAdminActor(),
      orderUrl: resolveB2bOrderUrl(request.nextUrl.origin, id),
      notifyCustomer: body.notifyCustomer !== false,
    });
    return NextResponse.json({
      success: documents.every((d) => d.issued),
      documents,
      order: await getAdminB2bOrderDetail(id),
    });
  } catch (err) {
    return b2bErrorResponse(err, 'admin_resend_order_documents', { orderId: id });
  }
}
