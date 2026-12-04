import { randomUUID } from 'crypto';
import { Prisma } from '@prisma/client';
import * as Sentry from '@sentry/nextjs';
import { db } from '@/lib/db';
import type { B2bCampaignProduct, B2bCampaignSummary } from '@/types';
import { B2bServiceError } from './errors';
import { isMarketingEligible } from './marketing-preferences';
import { publicCampaignUrl, renderCampaignEmail, sanitizeCampaignBody } from './campaign-template';
import { generateCampaignPriceList } from './campaign-price-list';
import { getFromAddress, getTransporter } from './emails';
import { generateRawToken, hashToken } from './tokens';

const BATCH_SIZE = 5;
const LEASE_MS = 120_000;

function ids(value: unknown, maximum: number): string[] {
  if (!Array.isArray(value) || value.length > maximum ||
      value.some((id) => typeof id !== 'string' || !id || id.length > 64)) {
    throw new B2bServiceError('Selección no válida.', 400);
  }
  return [...new Set<string>(value)];
}

export async function prepareCampaign(raw: Record<string, unknown>, origin: string, options: { preview?: boolean } = {}) {
  if (typeof raw.subject !== 'string' || !raw.subject.trim() || raw.subject.length > 200 ||
      /[\r\n]/.test(raw.subject) || typeof raw.bodyHtml !== 'string' || raw.bodyHtml.length > 30_000 ||
      typeof raw.attachPriceList !== 'boolean') {
    throw new B2bServiceError('Revisa el asunto (máximo 200 caracteres) y el mensaje.', 400);
  }
  const bodyHtml = sanitizeCampaignBody(raw.bodyHtml);
  if (!bodyHtml.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim()) {
    throw new B2bServiceError('Escribe un mensaje.', 400);
  }
  const productIds = ids(raw.productIds, 24);
  const recipientIds = ids(raw.recipientIds, 10_000);
  if (!recipientIds.length) throw new B2bServiceError('Selecciona al menos un destinatario.', 400);
  const [products, customers] = await Promise.all([
    db.product.findMany({
      where: { id: { in: productIds }, visible: true, b2bPrice: { gt: 0 } },
      select: { id: true, name: true, slug: true, imageUrl: true },
    }),
    db.b2bCustomer.findMany({
      where: { id: { in: recipientIds } },
      select: { id: true, email: true, status: true, marketingEmailsEnabled: true },
    }),
  ]);
  if (products.length !== productIds.length) {
    throw new B2bServiceError('Algún producto ya no está disponible en el catálogo B2B.', 400);
  }
  const featured: B2bCampaignProduct[] = productIds.map((id) => {
    const product = products.find((p) => p.id === id)!;
    return { ...product, imageUrl: product.imageUrl ? publicCampaignUrl(product.imageUrl, origin, options.preview) : null };
  });
  const eligible = customers.filter(isMarketingEligible);
  return { subject: raw.subject.trim(), bodyHtml, products: featured,
    attachPriceList: raw.attachPriceList, eligibleIds: eligible.map((c) => c.id),
    excluded: recipientIds.length - eligible.length };
}

export async function queueCampaign(raw: Record<string, unknown>, actor: string, origin: string) {
  if (typeof raw.idempotencyKey !== 'string' || !/^[a-zA-Z0-9-]{16,64}$/.test(raw.idempotencyKey)) {
    throw new B2bServiceError('La clave de envío no es válida.', 400);
  }
  const existing = await db.b2bEmailCampaign.findUnique({ where: { idempotencyKey: raw.idempotencyKey } });
  if (existing) return existing.id;
  const prepared = await prepareCampaign(raw, origin);
  if (!prepared.eligibleIds.length) throw new B2bServiceError('No hay destinatarios con suscripción activa.', 400);
  // Validate all public URLs (origin, images, product links) before the campaign can be queued.
  publicCampaignUrl('/b2b/baja', origin);
  renderCampaignEmail({ ...prepared, origin, unsubscribeUrl: `${origin}/b2b/baja` });
  const data = {
    idempotencyKey: raw.idempotencyKey, subject: prepared.subject, bodyHtml: prepared.bodyHtml,
    products: prepared.products.map((p) => ({ ...p })), attachPriceList: prepared.attachPriceList, createdBy: actor,
    recipients: { create: prepared.eligibleIds.map((customerId) => ({ customerId })) },
  };
  try {
    return (await db.b2bEmailCampaign.create({ data })).id;
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return (await db.b2bEmailCampaign.findUniqueOrThrow({ where: { idempotencyKey: raw.idempotencyKey } })).id;
    }
    throw error;
  }
}

function readProducts(value: Prisma.JsonValue): B2bCampaignProduct[] {
  if (!Array.isArray(value)) throw new Error('Invalid campaign product snapshot');
  return value.map((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry) ||
        typeof entry.id !== 'string' || typeof entry.name !== 'string' ||
        (entry.imageUrl !== null && typeof entry.imageUrl !== 'string')) {
      throw new Error('Invalid campaign product snapshot');
    }
    return {
      id: entry.id, name: entry.name, imageUrl: entry.imageUrl,
      ...(typeof entry.slug === 'string' && entry.slug ? { slug: entry.slug } : {}),
    };
  });
}

export async function campaignSummary(id: string): Promise<B2bCampaignSummary> {
  const campaign = await db.b2bEmailCampaign.findUnique({
    where: { id },
    include: { recipients: { select: { status: true, lastError: true, customer: { select: { email: true } } } } },
  });
  if (!campaign) throw new B2bServiceError('Campaña no encontrada.', 404);
  const counts = { pending: 0, sending: 0, accepted: 0, failed: 0, unknown: 0, excluded: 0 };
  for (const recipient of campaign.recipients) {
    switch (recipient.status) {
      case 'PENDING': counts.pending++; break;
      case 'SENDING': counts.sending++; break;
      case 'ACCEPTED': counts.accepted++; break;
      case 'FAILED': counts.failed++; break;
      case 'UNKNOWN': counts.unknown++; break;
      case 'EXCLUDED': counts.excluded++; break;
    }
  }
  return { id, subject: campaign.subject, createdBy: campaign.createdBy, createdAt: campaign.createdAt.toISOString(),
    completedAt: campaign.completedAt?.toISOString() ?? null, total: campaign.recipients.length, ...counts,
    failures: campaign.recipients.filter((r) => r.status === 'FAILED' || r.status === 'UNKNOWN')
      .map((r) => ({ email: r.customer.email, status: r.status, error: r.lastError })),
  };
}

/** SMTP cannot provide exactly-once delivery. Never automatically retry an ambiguous attempt. */
export function definitiveSmtpRejection(error: unknown): boolean {
  if (!error || typeof error !== 'object' || !('responseCode' in error)) return false;
  return typeof error.responseCode === 'number' && error.responseCode >= 400 && error.responseCode < 600;
}

export async function processCampaignBatch(origin: string, campaignId: string) {
  const startedAt = Date.now();
  const intervalMs = Number(process.env.B2B_CAMPAIGN_INTERVAL_MS ?? '1000');
  if (!Number.isSafeInteger(intervalMs) || intervalMs < 1000 || intervalMs > 3_600_000) {
    throw new Error('B2B_CAMPAIGN_INTERVAL_MS must be an integer between 1000 and 3600000.');
  }
  let nextDispatchAt = 0;
  const owner = randomUUID();
  await db.b2bCampaignDispatch.upsert({
    where: { id: 'commercial' }, create: { id: 'commercial', lockedUntil: new Date(0) }, update: {},
  });
  const acquired = await db.b2bCampaignDispatch.updateMany({
    where: { id: 'commercial', lockedUntil: { lt: new Date() } },
    data: { owner, lockedUntil: new Date(Date.now() + LEASE_MS) },
  });
  if (!acquired.count) {
    const lease = await db.b2bCampaignDispatch.findUniqueOrThrow({
      where: { id: 'commercial' }, select: { owner: true, lockedUntil: true },
    });
    const wait = Math.max(1000, lease.lockedUntil.getTime() - Date.now());
    return { busy: true, retryAfterMs: lease.owner ? Math.min(wait, 5000) : wait };
  }
  try {
    // A previous invocation may have died after SMTP accepted a message.
    await db.b2bCampaignRecipient.updateMany({
      where: { campaignId, status: 'SENDING' },
      data: { status: 'UNKNOWN', lastError: 'Envío interrumpido: comprobar SMTP antes de cualquier reenvío.' },
    });
    await db.b2bEmailCampaign.updateMany({
      where: { id: campaignId, completedAt: null, recipients: { none: { status: { in: ['PENDING', 'SENDING'] } } } },
      data: { completedAt: new Date() },
    });
    const rows = await db.b2bCampaignRecipient.findMany({
      where: { campaignId, status: 'PENDING' }, orderBy: { id: 'asc' }, take: BATCH_SIZE,
      include: { campaign: true },
    });
    if (!rows.length) return { busy: false };
    const transporter = getTransporter();
    const attachments = new Map<string, Awaited<ReturnType<typeof generateCampaignPriceList>>>();
    for (const row of rows) {
      const waitMs = Math.max(0, nextDispatchAt - Date.now());
      if (Date.now() - startedAt + waitMs > 35_000) break;
      if (waitMs) await new Promise((resolve) => setTimeout(resolve, waitMs));
      const campaign = row.campaign;
      // Generate in memory at dispatch time, before claiming a recipient.
      if (campaign.attachPriceList && !attachments.has(campaign.id)) {
        attachments.set(campaign.id, await generateCampaignPriceList());
      }
      const customer = await db.b2bCustomer.findUniqueOrThrow({ where: { id: row.customerId },
        select: { email: true, status: true, marketingEmailsEnabled: true } });
      if (!isMarketingEligible(customer)) {
        await db.b2bCampaignRecipient.updateMany({
          where: { id: row.id, status: 'PENDING' }, data: { status: 'EXCLUDED' },
        });
        continue;
      }
      const rawToken = generateRawToken();
      const unsubscribeUrl = `${origin}/b2b/baja?token=${rawToken}`;
      const rendered = renderCampaignEmail({
        ...campaign, products: readProducts(campaign.products), origin, unsubscribeUrl,
      });
      await db.b2bUnsubscribeToken.create({ data: { customerId: row.customerId, tokenHash: hashToken(rawToken) } });
      const claimed = await db.b2bCampaignRecipient.updateMany({
        where: { id: row.id, status: 'PENDING' },
        data: { status: 'SENDING', attemptedAt: new Date(), lastError: null },
      });
      if (!claimed.count) continue;
      try {
        // Check again after preparing the attachment/token and immediately before SMTP.
        const latest = await db.b2bCustomer.findUniqueOrThrow({ where: { id: row.customerId },
          select: { email: true, status: true, marketingEmailsEnabled: true } });
        if (!isMarketingEligible(latest)) {
          await db.b2bCampaignRecipient.update({ where: { id: row.id }, data: { status: 'EXCLUDED' } });
          continue;
        }
        const attachment = attachments.get(campaign.id);
        const info: { accepted?: unknown[]; rejected?: unknown[] } = await transporter.sendMail({
          from: getFromAddress('TCG Iberia <sales@tcgiberia.com>'),
          to: latest.email, subject: campaign.subject, html: rendered.html, text: rendered.text,
          messageId: `<b2b-campaign-${row.id}@${new URL(origin).hostname}>`,
          headers: { 'List-Unsubscribe': `<${unsubscribeUrl}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
          attachments: attachment ? [attachment] : [],
        });
        const accepted = Boolean(info.accepted?.length);
        await db.b2bCampaignRecipient.update({
          where: { id: row.id },
          data: accepted ? { status: 'ACCEPTED', acceptedAt: new Date() }
            : { status: info.rejected?.length ? 'FAILED' : 'UNKNOWN', lastError: 'SMTP no confirmó la aceptación del destinatario.' },
        });
      } catch (error) {
        Sentry.captureException(error, { tags: { module: 'b2b', action: 'campaign_send' }, extra: { recipientId: row.id } });
        await db.b2bCampaignRecipient.update({
          where: { id: row.id },
          data: { status: definitiveSmtpRejection(error) ? 'FAILED' : 'UNKNOWN',
            lastError: definitiveSmtpRejection(error) ? 'SMTP rechazó el correo.' : 'Resultado SMTP incierto. Revisar proveedor; no se reintentará automáticamente.' },
        });
      }
      nextDispatchAt = Date.now() + intervalMs;
    }
    const campaignIds = [...new Set(rows.map((r) => r.campaignId))];
    for (const id of campaignIds) {
      const remaining = await db.b2bCampaignRecipient.count({ where: { campaignId: id, status: { in: ['PENDING', 'SENDING'] } } });
      if (!remaining) await db.b2bEmailCampaign.update({ where: { id }, data: { completedAt: new Date() } });
    }
    return { busy: false };
  } finally {
    await db.b2bCampaignDispatch.updateMany({
      where: { id: 'commercial', owner },
      data: { owner: null, lockedUntil: new Date(Math.max(Date.now(), nextDispatchAt)) },
    });
  }
}

export async function retryCampaignFailures(id: string) {
  const exists = await db.b2bEmailCampaign.findUnique({ where: { id }, select: { id: true } });
  if (!exists) throw new B2bServiceError('Campaña no encontrada.', 404);
  await db.$transaction([
    db.b2bCampaignRecipient.updateMany({ where: { campaignId: id, status: 'FAILED' }, data: { status: 'PENDING', lastError: null } }),
    db.b2bEmailCampaign.update({ where: { id }, data: { completedAt: null } }),
  ]);
}
