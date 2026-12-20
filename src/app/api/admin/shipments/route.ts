import { NextRequest, NextResponse } from 'next/server';
import type { Prisma } from '@prisma/client';
import { db } from '@/lib/db';
import { isAdminAuthenticated } from '@/lib/admin-auth';
import { captureServerError } from '@/lib/observability/sentry';
import { parseLocalDateRange } from '@/lib/shipping/correos/date-range';

export const dynamic = 'force-dynamic';

const PAGE_SIZES = [25, 50, 100] as const;
const MAX_FILTER_LENGTH = 100;

const SHIPMENT_SELECT = {
  id: true,
  orderNumber: true,
  createdAt: true,
  status: true,
  shippingProvider: true,
  trackingNumber: true,
  shippedAt: true,
} satisfies Prisma.OrderSelect;

function readFilter(request: NextRequest, name: string): string | null {
  const value = request.nextUrl.searchParams.get(name)?.trim().slice(0, MAX_FILTER_LENGTH);
  return value ? value : null;
}

/**
 * GET /api/admin/shipments?page=1&pageSize=25&orderNumber=...&tracking=...
 * Orders that have a tracking number, newest order first.
 *
 * With `from`/`to` (YYYY-MM-DD): returns `{ candidates }`, EVERY Correos order with a
 * tracking number (other filters still apply), unpaginated. The pre-registration date
 * only exists in Correos, so the client checks each one and matches it exactly.
 */
export async function GET(request: NextRequest) {
  if (!isAdminAuthenticated(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const params = request.nextUrl.searchParams;
    const page = Math.max(1, parseInt(params.get('page') || '1', 10) || 1);
    const requestedSize = parseInt(params.get('pageSize') || '25', 10);
    const pageSize = (PAGE_SIZES as readonly number[]).includes(requestedSize) ? requestedSize : PAGE_SIZES[0];
    const orderFilter = readFilter(request, 'orderNumber');
    const trackingFilter = readFilter(request, 'tracking');

    const conditions: Prisma.OrderWhereInput[] = [
      { trackingNumber: { not: null } },
      { trackingNumber: { not: '' } },
    ];
    if (orderFilter) {
      conditions.push({
        OR: [{ orderNumber: { contains: orderFilter, mode: 'insensitive' } }, { id: orderFilter }],
      });
    }
    if (trackingFilter) {
      conditions.push({ trackingNumber: { contains: trackingFilter, mode: 'insensitive' } });
    }
    const where: Prisma.OrderWhereInput = { AND: conditions };

    // Date mode: the pre-registration date lives in Correos, not in the database, so
    // every candidate is returned and the client filters/paginates after the lookups.
    if (params.has('from') || params.has('to')) {
      const range = parseLocalDateRange(params.get('from'), params.get('to'));
      if (!range) {
        return NextResponse.json({ error: 'Invalid date range' }, { status: 400 });
      }
      conditions.push({ shippingProvider: 'CORREOS' });
      const candidates = await db.order.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        select: SHIPMENT_SELECT,
      });
      return NextResponse.json({ candidates }, { headers: { 'Cache-Control': 'private, no-store' } });
    }

    const [orders, total] = await Promise.all([
      db.order.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: SHIPMENT_SELECT,
      }),
      db.order.count({ where }),
    ]);

    return NextResponse.json(
      {
        shipments: orders,
        total,
        page,
        pageSize,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
      },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (error) {
    captureServerError({ error, module: 'admin_shipments_list_api', request });
    return NextResponse.json({ error: 'Failed to fetch shipments' }, { status: 500 });
  }
}
