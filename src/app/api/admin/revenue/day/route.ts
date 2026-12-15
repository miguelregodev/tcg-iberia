import { NextRequest, NextResponse } from 'next/server';
import { isAdminAuthenticated } from '@/lib/admin-auth';
import { captureServerError } from '@/lib/observability/sentry';
import {
  parseRevenuePage, parseRevenueRange, parseRevenueScope, RevenueInputError,
} from '@/lib/revenue/calendar';
import { getRevenueDay } from '@/lib/revenue/queries';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  if (!isAdminAuthenticated(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  try {
    const params = request.nextUrl.searchParams;
    const { start } = parseRevenueRange(params.get('date'), params.get('date'));
    const scope = parseRevenueScope(params.get('channel'));
    const page = parseRevenuePage(params.get('page'));
    return NextResponse.json(await getRevenueDay(start, scope, page), {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch (error) {
    if (error instanceof RevenueInputError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    console.error('GET /api/admin/revenue/day error', error);
    captureServerError({ error, module: 'admin_revenue_day', request });
    return NextResponse.json({ error: 'No se pudieron cargar los pedidos del día.' }, { status: 500 });
  }
}
