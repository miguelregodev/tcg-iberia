import { NextRequest, NextResponse } from 'next/server';
import { isAdminAuthenticated } from '@/lib/admin-auth';
import { captureServerError } from '@/lib/observability/sentry';
import { MAX_TRACKING_NUMBERS_PER_REQUEST } from '@/lib/shipping/correos/tracking-numbers';
import { getCorreosShipmentTracking } from '@/lib/shipping/correos/shipment-tracking';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * GET /api/admin/shipments/tracking?tracking=A&tracking=B[&refresh=1]
 * Correos timelines keyed by the requested number, using the associated shipment
 * when present. `refresh=1` bypasses the short-lived cache.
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
    const tracking = await getCorreosShipmentTracking(trackingNumbers, {
      refresh: request.nextUrl.searchParams.get('refresh') === '1',
    });
    return NextResponse.json({ tracking }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    captureServerError({ error, module: 'admin_shipments_tracking_api', request });
    return NextResponse.json({ error: 'Failed to fetch Correos tracking' }, { status: 500 });
  }
}
