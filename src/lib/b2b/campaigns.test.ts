import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  customer: { findMany: vi.fn(), findUniqueOrThrow: vi.fn() },
  product: { findMany: vi.fn() },
  campaign: { create: vi.fn(), findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
  recipient: { findMany: vi.fn(), updateMany: vi.fn(), update: vi.fn(), count: vi.fn() },
  dispatch: { upsert: vi.fn(), updateMany: vi.fn(), findUniqueOrThrow: vi.fn() },
  token: { create: vi.fn() },
  sendMail: vi.fn(), spreadsheet: vi.fn(), transaction: vi.fn(),
}));
vi.mock('@/lib/db', () => ({ db: {
  b2bCustomer: m.customer, product: m.product, b2bEmailCampaign: m.campaign,
  b2bCampaignRecipient: m.recipient, b2bCampaignDispatch: m.dispatch, b2bUnsubscribeToken: m.token,
  $transaction: m.transaction,
} }));
vi.mock('@/lib/b2b/campaign-price-list', () => ({ generateCampaignPriceList: m.spreadsheet }));
vi.mock('nodemailer', () => ({ createTransport: () => ({ sendMail: m.sendMail }) }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
import { prepareCampaign, processCampaignBatch, queueCampaign, retryCampaignFailures } from './campaigns';

const origin = 'https://tcg.example';
const campaign = { id: 'campaign', subject: 'Novedades', bodyHtml: '<p>Hola</p>', products: [], attachPriceList: false };
interface Row { id: string; customerId: string; campaignId: string; status: string; campaign: typeof campaign }
let rows: Row[];
const eligible = { id: 'customer', email: 'buyer@example.com', status: 'ACTIVE', marketingEmailsEnabled: true };
const payload = { subject: 'Novedades', bodyHtml: '<p>Hola</p>', productIds: [], recipientIds: ['customer'], attachPriceList: false,
  idempotencyKey: 'campaign-request-1234' };

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  vi.stubEnv('SMTP_HOST', 'smtp.example');
  vi.stubEnv('SMTP_PORT', '587');
  vi.stubEnv('SMTP_USER', 'test');
  vi.stubEnv('SMTP_PASSWORD', 'test');
  Reflect.set(globalThis, '_tcgMailer', { transporter: null });
  rows = [{ id: 'recipient-one', customerId: 'customer', campaignId: 'campaign', status: 'PENDING', campaign }];
  m.customer.findMany.mockResolvedValue([eligible]);
  m.customer.findUniqueOrThrow.mockResolvedValue(eligible);
  m.product.findMany.mockResolvedValue([]);
  m.dispatch.updateMany.mockResolvedValue({ count: 1 });
  m.dispatch.findUniqueOrThrow.mockResolvedValue({ owner: 'worker', lockedUntil: new Date(Date.now() + 120_000) });
  m.recipient.findMany.mockImplementation(async ({ where }) =>
    rows.filter((r) => r.status === 'PENDING' && r.campaignId === where.campaignId));
  m.recipient.updateMany.mockImplementation(async ({ where, data }) => {
    let count = 0;
    for (const row of rows) {
      if ((!where.id || row.id === where.id) && row.status === where.status &&
          (!where.campaignId || row.campaignId === where.campaignId)) { Object.assign(row, data); count++; }
    }
    return { count };
  });
  m.recipient.update.mockImplementation(async ({ where, data }) => {
    const row = rows.find((r) => r.id === where.id);
    Object.assign(row!, data);
    return row;
  });
  m.recipient.count.mockImplementation(async ({ where }) =>
    rows.filter((r) => r.campaignId === where.campaignId && ['PENDING', 'SENDING'].includes(r.status)).length);
  m.campaign.findUnique.mockResolvedValue(null);
  m.campaign.create.mockResolvedValue({ id: 'campaign' });
  m.sendMail.mockResolvedValue({ accepted: [eligible.email], rejected: [] });
  m.transaction.mockImplementation(async (operations) => Promise.all(operations));
});
afterEach(() => {
  vi.useRealTimers(); vi.unstubAllEnvs(); Reflect.deleteProperty(globalThis, '_tcgMailer');
});

async function dispatch(campaignId = 'campaign') {
  const result = processCampaignBatch(origin, campaignId);
  await vi.runAllTimersAsync();
  return result;
}

describe('commercial campaign delivery', () => {
  it('never queues localhost emails, even in development with a forged preview flag', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    await expect(queueCampaign({ ...payload, preview: true }, 'admin:test', 'http://localhost:3000'))
      .rejects.toThrow('HTTPS');
    expect(m.campaign.create).not.toHaveBeenCalled();
    expect(m.sendMail).not.toHaveBeenCalled();
  });
  it('sends subscribed B2B recipients separately with unique opt-outs and RFC 8058 headers', async () => {
    rows.push({ ...rows[0], id: 'recipient-two', customerId: 'customer-two' });
    m.customer.findUniqueOrThrow.mockImplementation(async ({ where }) => ({
      ...eligible, email: where.id === 'customer' ? 'one@example.com' : 'two@example.com',
    }));
    await dispatch();
    expect(m.sendMail).toHaveBeenCalledTimes(2);
    const messages = m.sendMail.mock.calls.map(([message]) => message);
    expect(messages.map((message) => message.to)).toEqual(['one@example.com', 'two@example.com']);
    for (const message of messages) {
      expect(message).not.toHaveProperty('cc');
      expect(message).not.toHaveProperty('bcc');
      expect(message.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
      expect(message.headers['List-Unsubscribe']).toMatch(/^<https:\/\/tcg.example\/b2b\/baja\?token=[\w-]{43}>$/);
      expect(message.html).toContain(message.headers['List-Unsubscribe'].slice(1, -1));
    }
    expect(messages[0].headers['List-Unsubscribe']).not.toBe(messages[1].headers['List-Unsubscribe']);
    expect(m.token.create.mock.calls[0][0].data.tokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(rows.map((r) => r.status)).toEqual(['ACCEPTED', 'ACCEPTED']);
  });
  it('filters manipulated selections and prevents forcing an unsubscribed or inactive customer', async () => {
    m.customer.findMany.mockResolvedValue([
      eligible,
      { ...eligible, id: 'unsubscribed', marketingEmailsEnabled: false },
      { ...eligible, id: 'disabled', status: 'DISABLED' },
      { ...eligible, id: 'invalid-email', email: 'bad' },
    ]);
    const prepared = await prepareCampaign({ ...payload,
      recipientIds: ['customer', 'unsubscribed', 'disabled', 'invalid-email', 'retail-id'] }, origin);
    expect(prepared.eligibleIds).toEqual(['customer']);
    expect(prepared.excluded).toBe(4);
    m.customer.findMany.mockResolvedValue([{ ...eligible, marketingEmailsEnabled: false }]);
    await expect(queueCampaign(payload, 'admin:test', origin)).rejects.toThrow('No hay destinatarios');
    expect(m.campaign.create).not.toHaveBeenCalled();
  });
  it('excludes a queued customer who unsubscribes immediately before SMTP', async () => {
    m.customer.findUniqueOrThrow.mockResolvedValueOnce(eligible)
      .mockResolvedValueOnce({ ...eligible, marketingEmailsEnabled: false });
    await dispatch();
    expect(rows[0].status).toBe('EXCLUDED');
    expect(m.sendMail).not.toHaveBeenCalled();
  });
  it('does not resend accepted recipients when the worker or queue request is retried', async () => {
    await dispatch();
    await dispatch();
    expect(m.sendMail).toHaveBeenCalledTimes(1);
    m.campaign.findUnique.mockResolvedValue({ id: 'campaign' });
    expect(await queueCampaign(payload, 'admin:test', origin)).toBe('campaign');
    expect(m.campaign.create).not.toHaveBeenCalled();
  });
  it('resumes only the selected campaign and leaves other paused campaigns untouched', async () => {
    rows.push({ ...rows[0], id: 'other-recipient', campaignId: 'other',
      campaign: { ...campaign, id: 'other' } });
    rows.push({ ...rows[1], id: 'other-interrupted', status: 'SENDING' });
    await dispatch();
    expect(rows.map((r) => r.status)).toEqual(['ACCEPTED', 'PENDING', 'SENDING']);
    await dispatch('other');
    expect(rows.map((r) => r.status)).toEqual(['ACCEPTED', 'ACCEPTED', 'UNKNOWN']);
    expect(m.sendMail).toHaveBeenCalledTimes(2);
  });
  it('continues after one SMTP rejection and makes only definitive failures retryable', async () => {
    rows.push({ ...rows[0], id: 'recipient-two' });
    m.sendMail.mockRejectedValueOnce({ responseCode: 550 });
    await dispatch();
    expect(rows.map((r) => r.status)).toEqual(['FAILED', 'ACCEPTED']);
    m.campaign.findUnique.mockResolvedValue({ id: 'campaign' });
    await retryCampaignFailures('campaign');
    m.customer.findUniqueOrThrow.mockResolvedValue({ ...eligible, marketingEmailsEnabled: false });
    await dispatch();
    expect(rows.map((r) => r.status)).toEqual(['EXCLUDED', 'ACCEPTED']);
    expect(m.sendMail).toHaveBeenCalledTimes(2);
  });
  it('retains ambiguous results without re-sending on worker retries', async () => {
    m.sendMail.mockRejectedValueOnce(new Error('connection lost after DATA'));
    await dispatch();
    await dispatch();
    expect(rows[0].status).toBe('UNKNOWN');
    expect(m.sendMail).toHaveBeenCalledTimes(1);
  });
  it('does not duplicate a message if SMTP accepts it but persisting acceptance fails', async () => {
    m.recipient.update.mockRejectedValueOnce(new Error('database connection lost'));
    await dispatch();
    await dispatch();
    expect(rows[0].status).toBe('UNKNOWN');
    expect(m.sendMail).toHaveBeenCalledTimes(1);
  });
  it('marks an interrupted sending attempt unknown, rather than blindly recovering it', async () => {
    rows[0].status = 'SENDING';
    await dispatch();
    expect(rows[0].status).toBe('UNKNOWN');
    expect(m.sendMail).not.toHaveBeenCalled();
  });
  it('honors the persistent global dispatch lease across concurrent invocations', async () => {
    m.dispatch.updateMany.mockResolvedValueOnce({ count: 0 });
    expect(await dispatch()).toEqual({ busy: true, retryAfterMs: 5000 });
    expect(m.sendMail).not.toHaveBeenCalled();
  });
  it('returns the remaining cooldown so the admin screen does not poll unnecessarily', async () => {
    m.dispatch.updateMany.mockResolvedValueOnce({ count: 0 });
    m.dispatch.findUniqueOrThrow.mockResolvedValue({ owner: null, lockedUntil: new Date(Date.now() + 60_000) });
    expect(await dispatch()).toEqual({ busy: true, retryAfterMs: 60_000 });
    expect(m.sendMail).not.toHaveBeenCalled();
  });
  it('carries a slow provider throttle across batch boundaries instead of exceeding the function budget', async () => {
    vi.stubEnv('B2B_CAMPAIGN_INTERVAL_MS', '60000');
    rows.push({ ...rows[0], id: 'recipient-two' });
    await dispatch();
    expect(m.sendMail).toHaveBeenCalledTimes(1);
    expect(rows.map((r) => r.status)).toEqual(['ACCEPTED', 'PENDING']);
    const release = m.dispatch.updateMany.mock.calls.at(-1)![0];
    expect(release.data.lockedUntil.getTime()).toBeGreaterThan(Date.now());
  });
  it('generates the latest Excel in memory once per campaign batch and attaches it individually', async () => {
    rows[0].campaign = { ...campaign, attachPriceList: true };
    rows.push({ ...rows[0], id: 'recipient-two' });
    const attachment = { filename: 'prices.xlsx', content: Buffer.from('xlsx'), contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
    m.spreadsheet.mockResolvedValue(attachment);
    await dispatch();
    expect(m.spreadsheet).toHaveBeenCalledTimes(1);
    expect(m.sendMail).toHaveBeenCalledTimes(2);
    for (const [message] of m.sendMail.mock.calls) expect(message.attachments).toEqual([attachment]);
  });
});
