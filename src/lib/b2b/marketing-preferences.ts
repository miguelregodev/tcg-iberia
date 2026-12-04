import { db } from '@/lib/db';
import { B2bServiceError } from './errors';
import { hashToken } from './tokens';
import { isValidEmail } from './validation';

export function isMarketingEligible(customer: {
  status: string; email: string; marketingEmailsEnabled: boolean;
}): boolean {
  return customer.status === 'ACTIVE' && customer.marketingEmailsEnabled &&
    isValidEmail(customer.email) && !/[\r\n]/.test(customer.email);
}

export function isValidUnsubscribeToken(token: string): boolean {
  return /^[A-Za-z0-9_-]{43}$/.test(token);
}

export async function changeMarketingPreference(customerId: string, raw: Record<string, unknown>, actor: string) {
  const { enabled, legalBasis, reason } = raw;
  if (typeof enabled !== 'boolean' || typeof reason !== 'string' ||
      reason.trim().length < 10 || reason.length > 2000 ||
      (enabled && legalBasis !== 'EXPLICIT_CONSENT')) {
    throw new B2bServiceError('Indica el cambio y su motivo (10-2000 caracteres). Para activar se requiere consentimiento explícito documentado.', 400);
  }
  return db.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "B2bCustomer" WHERE "id" = ${customerId} FOR UPDATE`;
    if (!rows.length) throw new B2bServiceError('Cliente no encontrado.', 404);
    const customer = await tx.b2bCustomer.findUniqueOrThrow({ where: { id: customerId } });
    if (customer.marketingEmailsEnabled === enabled) return customer;
    const now = new Date();
    await tx.b2bMarketingPreferenceEvent.create({
      data: { customerId, enabled, source: 'ADMIN', actor, reason: reason.trim(),
        legalBasis: enabled ? 'EXPLICIT_CONSENT' : null },
    });
    return tx.b2bCustomer.update({
      where: { id: customerId },
      data: {
        marketingEmailsEnabled: enabled, marketingChangedAt: now, marketingChangeSource: 'ADMIN',
        ...(enabled ? { marketingSubscribedAt: now } : { marketingUnsubscribedAt: now }),
      },
    });
  });
}

export async function unsubscribeMarketing(rawToken: string, source: 'EMAIL_LINK' | 'EMAIL_CLIENT') {
  if (!isValidUnsubscribeToken(rawToken)) {
    throw new B2bServiceError('El enlace de baja no es válido o ha caducado.', 400);
  }
  return db.$transaction(async (tx) => {
    const token = await tx.b2bUnsubscribeToken.findUnique({ where: { tokenHash: hashToken(rawToken) } });
    if (!token || (token.expiresAt && token.expiresAt <= new Date())) {
      throw new B2bServiceError('El enlace de baja no es válido o ha caducado.', 400);
    }
    await tx.$queryRaw`SELECT "id" FROM "B2bCustomer" WHERE "id" = ${token.customerId} FOR UPDATE`;
    const customer = await tx.b2bCustomer.findUniqueOrThrow({ where: { id: token.customerId } });
    if (!customer.marketingEmailsEnabled) return;
    const now = new Date();
    await tx.b2bCustomer.update({
      where: { id: customer.id },
      data: { marketingEmailsEnabled: false, marketingUnsubscribedAt: now,
        marketingChangedAt: now, marketingChangeSource: source },
    });
    await tx.b2bMarketingPreferenceEvent.create({
      data: { customerId: customer.id, enabled: false, source, actor: 'customer',
        reason: 'Baja solicitada desde una comunicación comercial.' },
    });
  });
}
