import { NextRequest, NextResponse } from 'next/server';
import { isAdminAuthenticated } from '@/lib/admin-auth';
import { getAdminActor } from '@/lib/b2b/admin-auth';
import { captureServerError } from '@/lib/observability/sentry';
import { modifyPaidOrder } from '@/lib/orders/modify-paid-order';
import { OrderModificationError, parseRequestedLines } from '@/lib/orders/modification';

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  if (!isAdminAuthenticated(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  try {
    const { id } = await context.params;
    const body: unknown = await request.json();
    const items = body && typeof body === 'object' ? (body as Record<string, unknown>).items : undefined;
    const result = await modifyPaidOrder(id, parseRequestedLines(items), getAdminActor());
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof OrderModificationError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof SyntaxError) return NextResponse.json({ error: 'Pedido inválido.' }, { status: 400 });
    captureServerError({ error, module: 'admin_order_modify_api', request });
    return NextResponse.json({ error: 'No se pudo modificar el pedido.' }, { status: 500 });
  }
}
