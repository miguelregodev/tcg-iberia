import { NextRequest, NextResponse } from 'next/server';
import { isAdminAuthenticated } from '@/lib/admin-auth';
import { captureServerError } from '@/lib/observability/sentry';
import { parseRevenueRange, RevenueInputError } from '@/lib/revenue/calendar';
import { getRevenueReport } from '@/lib/revenue/queries';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  if (!isAdminAuthenticated(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  try {
    const params = request.nextUrl.searchParams;
    const range = parseRevenueRange(params.get('start'), params.get('end'));
    return NextResponse.json(await getRevenueReport(range), {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch (error) {
    if (error instanceof RevenueInputError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    console.error('GET /api/admin/revenue error', error);
    captureServerError({ error, module: 'admin_revenue', request });
    return NextResponse.json({ error: 'No se pudieron cargar los ingresos.' }, { status: 500 });
  }
}
