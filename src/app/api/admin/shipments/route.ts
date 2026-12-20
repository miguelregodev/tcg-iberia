import { NextRequest, NextResponse } from 'next/server';
import type { Prisma } from '@prisma/client';
import { db } from '@/lib/db';
import { isAdminAuthenticated } from '@/lib/admin-auth';
import { captureServerError } from '@/lib/observability/sentry';
import { parseLocalDateRange } from '@/lib/shipping/correos/date-range';
import { normalizeTrackingNumber } from '@/lib/shipping/correos/tracking-numbers';

export const dynamic = 'force-dynamic';

const PAGE_SIZES = [25, 50, 100] as const;
const MAX_FILTER_LENGTH = 100;

const ORDER_SELECT = {
  id: true,
  orderNumber: true,
  createdAt: true,
  status: true,
  shippingProvider: true,
  trackingNumber: true,
  shippedAt: true,
} satisfies Prisma.OrderSelect;

type ShipmentOrder = Prisma.OrderGetPayload<{ select: typeof ORDER_SELECT }>;
type OrderReference = Pick<ShipmentOrder, 'id' | 'orderNumber'>;

type ShipmentRow = {
  trackingNumber: string;
  orders: [OrderReference, ...OrderReference[]];
  createdAt: Date;
  status: ShipmentOrder['status'];
  shippingProvider: ShipmentOrder['shippingProvider'];
  shippedAt: Date | null;
};

function groupByTrackingNumber(orders: ShipmentOrder[]): ShipmentRow[] {
  const shipments = new Map<string, ShipmentRow>();
  for (const { id, orderNumber, trackingNumber, createdAt, status, shippingProvider, shippedAt } of orders) {
    const tracking = normalizeTrackingNumber(trackingNumber);
    if (!tracking) continue;

    const shipment = shipments.get(tracking);
    if (shipment) {
      shipment.orders.push({ id, orderNumber });
      shipment.shippingProvider ??= shippingProvider;
    } else {
      shipments.set(tracking, {
        trackingNumber: tracking,
        orders: [{ id, orderNumber }],
        createdAt,
        status,
        shippingProvider,
        shippedAt,
      });
    }
  }
  return [...shipments.values()];
}

function readFilter(request: NextRequest, name: string): string | null {
  const value = request.nextUrl.searchParams.get(name)?.trim().slice(0, MAX_FILTER_LENGTH);
  return value ? value : null;
}

/**
 * GET /api/admin/shipments?page=1&pageSize=25&orderNumber=...&tracking=...
 * One row per tracking number, newest order first. An order search includes all
 * orders sharing the matching order's tracking number.
 *
 * With `from`/`to` (YYYY-MM-DD): returns `{ candidates }`, EVERY Correos shipment with a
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
    const dateMode = params.has('from') || params.has('to');
    if (dateMode && !parseLocalDateRange(params.get('from'), params.get('to'))) {
      return NextResponse.json({ error: 'Invalid date range' }, { status: 400 });
    }

    const conditions: Prisma.OrderWhereInput[] = [
      { trackingNumber: { not: null } },
      { trackingNumber: { not: '' } },
    ];
    if (trackingFilter) {
      conditions.push({ trackingNumber: { contains: trackingFilter, mode: 'insensitive' } });
    }

    const orders = await db.order.findMany({
      where: { AND: conditions },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: ORDER_SELECT,
    });

    // Match the filters against whole groups so the order list stays complete.
    const orderNumberQuery = orderFilter?.toLowerCase();
    const shipments = groupByTrackingNumber(orders).filter((shipment) =>
      (!dateMode || shipment.shippingProvider === 'CORREOS') &&
      (!orderNumberQuery || shipment.orders.some(
        ({ id, orderNumber }) => id === orderFilter || orderNumber.toLowerCase().includes(orderNumberQuery)
      ))
    );
    // Date mode: the pre-registration date lives in Correos, not in the database, so
    // every candidate is returned and the client filters/paginates after the lookups.
    if (dateMode) {
      return NextResponse.json(
        { candidates: shipments },
        { headers: { 'Cache-Control': 'private, no-store' } }
      );
    }

    const total = shipments.length;

    return NextResponse.json(
      {
        shipments: shipments.slice((page - 1) * pageSize, page * pageSize),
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
