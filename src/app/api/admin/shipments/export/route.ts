import { NextRequest, NextResponse } from 'next/server';
import { isAdminAuthenticated } from '@/lib/admin-auth';
import { captureServerError } from '@/lib/observability/sentry';
import {
  XLSX_CONTENT_TYPE,
  buildShipmentsExportFileName,
  buildShipmentsExportWorkbook,
  filterExportRows,
  parseExportRows,
  type ShipmentsExportScope,
} from '@/lib/shipping/correos/shipments-export';
import { isWithinSingleMonth, parseLocalDateRange } from '@/lib/shipping/correos/date-range';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * POST /api/admin/shipments/export
 * Body: { scope: 'all' | 'claimable', from: 'YYYY-MM-DD', to: 'YYYY-MM-DD', rows: ShipmentExportRow[] }
 * The range must fall within a single calendar month and is matched against the
 * Correos pre-registration date. Returns an .xlsx download built in memory (never stored).
 */
export async function POST(request: NextRequest) {
  if (!isAdminAuthenticated(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body: { scope?: unknown; from?: unknown; to?: unknown; rows?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const scope = body.scope;
  if (scope !== 'all' && scope !== 'claimable') {
    return NextResponse.json({ error: 'Invalid scope' }, { status: 400 });
  }
  const range = parseLocalDateRange(body.from, body.to);
  if (!range || !isWithinSingleMonth(range)) {
    return NextResponse.json(
      { error: 'The date range must be within a single calendar month' },
      { status: 400 }
    );
  }
  const rows = parseExportRows(body.rows);
  if (!rows) {
    return NextResponse.json({ error: 'Invalid rows' }, { status: 400 });
  }

  try {
    const typedScope: ShipmentsExportScope = scope;
    const workbook = await buildShipmentsExportWorkbook(filterExportRows(rows, typedScope, range), typedScope);
    const fileName = buildShipmentsExportFileName(typedScope, range);
    return new NextResponse(new Uint8Array(workbook), {
      status: 200,
      headers: {
        'Content-Type': XLSX_CONTENT_TYPE,
        'Content-Disposition': `attachment; filename="${fileName}"`,
        'Content-Length': String(workbook.length),
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (error) {
    captureServerError({ error, module: 'admin_shipments_export_api', request });
    return NextResponse.json({ error: 'Failed to export shipments' }, { status: 500 });
  }
}
