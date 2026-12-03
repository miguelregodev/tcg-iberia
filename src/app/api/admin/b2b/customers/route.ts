/**
 * GET /api/admin/b2b/customers
 *
 * Returns the paginated list of B2B customers with basic profile info + login
 * metadata. Query params:
 *   ?status=PENDING|ACTIVE|DISABLED   (optional filter)
 *   ?q=freeText                       (matches email / company / vat)
 *
 * POST /api/admin/b2b/customers
 *
 * Creates a B2B customer directly by an admin, with the same documentation
 * fields and rules as approving a request. The customer starts PENDING and
 * receives the activation email, as in the approve flow.
 */

import { NextRequest, NextResponse } from 'next/server';
import * as Sentry from '@sentry/nextjs';
import type { B2bCustomerStatus, Prisma } from '@prisma/client';
import { db } from '@/lib/db';
import { isAdminAuthenticated } from '@/lib/b2b/admin-auth';
import { issueActivationToken, B2B_ACTIVATION_TOKEN_TTL_HOURS } from '@/lib/b2b/tokens';
import { sendB2bActivationEmail } from '@/lib/b2b/emails';
import {
  isValidActivity,
  isValidEmail,
  normalizeVat,
  truncate,
} from '@/lib/b2b/validation';
import { getB2bAppUrl } from '@/lib/b2b/app-url';

const VALID_STATUSES: readonly B2bCustomerStatus[] = ['PENDING', 'ACTIVE', 'DISABLED'];

export async function GET(request: NextRequest) {
  if (!isAdminAuthenticated(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const url = new URL(request.url);
  const rawStatus = url.searchParams.get('status');
  const q = url.searchParams.get('q')?.trim() ?? '';

  const where: Prisma.B2bCustomerWhereInput = {};
  if (rawStatus && VALID_STATUSES.includes(rawStatus as B2bCustomerStatus)) {
    where.status = rawStatus as B2bCustomerStatus;
  }
  if (q.length > 0) {
    where.OR = [
      { email: { contains: q, mode: 'insensitive' } },
      { companyName: { contains: q, mode: 'insensitive' } },
      { vatNumber: { contains: q, mode: 'insensitive' } },
      { contactName: { contains: q, mode: 'insensitive' } },
    ];
  }

  try {
    const customers = await db.b2bCustomer.findMany({
      where,
      orderBy: { createdAt: 'desc' },
    });
    return NextResponse.json({ customers });
  } catch {
    return NextResponse.json(
      { error: 'No se pudo cargar la lista de clientes.' },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  if (!isAdminAuthenticated(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Solicitud inválida.' }, { status: 400 });
  }

  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const companyName = truncate(body.companyName as string | undefined, 255);
  const vatNumber =
    typeof body.vatNumber === 'string' && body.vatNumber.trim().length > 0
      ? normalizeVat(body.vatNumber).slice(0, 64)
      : null;
  const activity = isValidActivity(body.activity) ? body.activity : null;
  const shippingAddress = truncate(body.shippingAddress as string | undefined, 2000);
  const contactName = truncate(body.contactName as string | undefined, 255);
  const phone = truncate(body.phone as string | undefined, 30);

  // Same required fields as approving a request.
  const missing: string[] = [];
  if (!companyName) missing.push('Razón social');
  if (!vatNumber) missing.push('NIF/CIF');
  if (!activity) missing.push('Tipo de actividad');
  if (!shippingAddress) missing.push('Dirección de envío');
  if (!contactName) missing.push('Persona de contacto');
  if (!phone) missing.push('Teléfono');
  if (!isValidEmail(email)) missing.push('Email válido');

  if (missing.length > 0) {
    return NextResponse.json(
      { error: `Faltan campos obligatorios: ${missing.join(', ')}.`, missing },
      { status: 400 }
    );
  }

  const existing = await db.b2bCustomer.findUnique({ where: { email }, select: { id: true } });
  if (existing) {
    return NextResponse.json({ error: 'Ya existe un cliente B2B con ese email.' }, { status: 409 });
  }

  const activationToken = issueActivationToken();
  const activationUrl = `${getB2bAppUrl(request.nextUrl.origin)}/b2b/activar/${activationToken.raw}`;

  try {
    const customer = await db.$transaction(async (tx) => {
      const created = await tx.b2bCustomer.create({
        data: {
          email,
          status: 'PENDING',
          companyName: companyName!,
          vatNumber: vatNumber!,
          equivalenceSurcharge: body.equivalenceSurcharge === true,
          activity: activity!,
          activityOther:
            activity === 'OTHER' ? truncate(body.activityOther as string | undefined, 255) : null,
          shippingAddress: shippingAddress!,
          billingAddress: truncate(body.billingAddress as string | undefined, 2000),
          contactName: contactName!,
          nationalId: truncate(body.nationalId as string | undefined, 64),
          phone: phone!,
          website: truncate(body.website as string | undefined, 500),
          estimatedVolume: truncate(body.estimatedVolume as string | undefined, 255),
          preferredLanguages: truncate(body.preferredLanguages as string | undefined, 255),
          notes: truncate(body.notes as string | undefined, 4000),
        },
      });

      await tx.b2bActivationToken.create({
        data: {
          customerId: created.id,
          tokenHash: activationToken.hash,
          expiresAt: activationToken.expiresAt,
        },
      });

      return created;
    });

    let emailSent = false;
    try {
      await sendB2bActivationEmail({
        email: customer.email,
        contactName: customer.contactName,
        companyName: customer.companyName,
        activationUrl,
        expiresAt: activationToken.expiresAt,
      });
      emailSent = true;
    } catch (err) {
      Sentry.captureException(err, {
        tags: { module: 'b2b', action: 'activation_email' },
        extra: { customerId: customer.id },
      });
    }

    return NextResponse.json(
      {
        success: true,
        emailSent,
        customer: { id: customer.id, email: customer.email, status: customer.status },
        activationLink: activationUrl,
        activationExpiresInHours: B2B_ACTIVATION_TOKEN_TTL_HOURS,
      },
      { status: 201 }
    );
  } catch (err) {
    Sentry.captureException(err, { tags: { module: 'b2b', action: 'create_customer' } });
    return NextResponse.json({ error: 'No se pudo crear el cliente.' }, { status: 500 });
  }
}
