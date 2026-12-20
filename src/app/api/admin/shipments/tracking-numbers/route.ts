import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { isAdminAuthenticated } from '@/lib/admin-auth';
import { captureServerError } from '@/lib/observability/sentry';
import { isValidTrackingNumber, normalizeTrackingNumber } from '@/lib/shipping/correos/tracking-numbers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/admin/shipments/tracking-numbers
 * Every distinct Correos tracking number across all orders, newest order first.
 * Used by the Shipments backoffice to refresh/export tracking in batches; date
 * matching on the Correos pre-registration event is done by the caller.
 */
export async function GET(request: NextRequest) {
  if (!isAdminAuthenticated(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const orders = await db.order.findMany({
      where: {
        shippingProvider: 'CORREOS',
        AND: [{ trackingNumber: { not: null } }, { trackingNumber: { not: '' } }],
      },
      orderBy: { createdAt: 'desc' },
      select: { trackingNumber: true },
    });

    const unique = new Set<string>();
    for (const { trackingNumber } of orders) {
      const tracking = normalizeTrackingNumber(trackingNumber);
      if (tracking && isValidTrackingNumber(tracking)) unique.add(tracking);
    }

    return NextResponse.json(
      { trackingNumbers: [...unique] },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (error) {
    captureServerError({ error, module: 'admin_shipments_tracking_numbers_api', request });
    return NextResponse.json({ error: 'Failed to fetch tracking numbers' }, { status: 500 });
  }
}
