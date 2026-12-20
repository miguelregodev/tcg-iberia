import { NextRequest, NextResponse } from 'next/server';
import { isAdminAuthenticated } from '@/lib/admin-auth';
import { captureServerError } from '@/lib/observability/sentry';
import { getCorreosDeliveryStatuses } from '@/lib/shipping/correos/delivery-status';
import { MAX_TRACKING_NUMBERS_PER_REQUEST } from '@/lib/shipping/correos/tracking-numbers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

/**
 * GET /api/admin/orders/correos-delivery-status?tracking=A&tracking=B
 * Delivery punctuality (2-business-day rule) for Correos tracking numbers.
 */
export async function GET(request: NextRequest) {
  if (!isAdminAuthenticated(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const trackingNumbers = request.nextUrl.searchParams.getAll('tracking');
  if (trackingNumbers.length > MAX_TRACKING_NUMBERS_PER_REQUEST) {
    return NextResponse.json(
      { error: `A maximum of ${MAX_TRACKING_NUMBERS_PER_REQUEST} tracking numbers is allowed.` },
      { status: 400 }
    );
  }

  try {
    const statuses = await getCorreosDeliveryStatuses(trackingNumbers);
    return NextResponse.json({ statuses }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    captureServerError({ error, module: 'admin_orders_correos_delivery_status', request });
    return NextResponse.json({ error: 'Failed to fetch Correos delivery status' }, { status: 500 });
  }
}
