import { NextRequest, NextResponse } from 'next/server';
import { isAdminAuthenticated } from '@/lib/admin-auth';
import { sendShipmentDelayClaimEmail } from '@/lib/email';
import { captureServerError } from '@/lib/observability/sentry';
import { isValidTrackingNumber, normalizeTrackingNumber } from '@/lib/shipping/correos/tracking-numbers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * POST /api/admin/shipments/claim  { "trackingNumber": "..." }
 * Sends the "Retraso en envio" claim email to Correos for a delayed shipment.
 */
export async function POST(request: NextRequest) {
  if (!isAdminAuthenticated(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body: { trackingNumber?: unknown };
  try {
    body = (await request.json()) as { trackingNumber?: unknown };
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const trackingNumber = normalizeTrackingNumber(typeof body.trackingNumber === 'string' ? body.trackingNumber : null);
  if (!trackingNumber || !isValidTrackingNumber(trackingNumber)) {
    return NextResponse.json({ error: 'Número de seguimiento no válido.' }, { status: 400 });
  }

  try {
    await sendShipmentDelayClaimEmail(trackingNumber);
    return NextResponse.json({ sent: true, trackingNumber });
  } catch (error) {
    captureServerError({ error, module: 'admin_shipments_claim_api', request });
    const message = error instanceof Error ? error.message : 'Error desconocido';
    return NextResponse.json({ error: `No se pudo enviar el correo a Correos: ${message}` }, { status: 502 });
  }
}
