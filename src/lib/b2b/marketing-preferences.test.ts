import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  customer: { findUniqueOrThrow: vi.fn(), update: vi.fn() },
  token: { findUnique: vi.fn() }, event: { create: vi.fn() }, query: vi.fn(),
  transaction: vi.fn(), authenticated: vi.fn(), sendMail: vi.fn(),
}));
vi.mock('@/lib/db', () => ({ db: { $transaction: m.transaction } }));
vi.mock('@/lib/b2b/admin-auth', () => ({ isAdminAuthenticated: m.authenticated, getAdminActor: () => 'admin:test' }));
vi.mock('nodemailer', () => ({ createTransport: () => ({ sendMail: m.sendMail }) }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
import { changeMarketingPreference, unsubscribeMarketing } from './marketing-preferences';
import { hashToken } from './tokens';
import { GET, POST } from '@/app/b2b/baja/route';
import { PUT } from '@/app/api/admin/b2b/customers/[id]/marketing/route';
import { sendB2bAccountReadyEmail } from './emails';

const rawToken = 'a'.repeat(43);
let enabled = true;
beforeEach(() => {
  vi.resetAllMocks();
  enabled = true;
  m.authenticated.mockReturnValue(true);
  m.transaction.mockImplementation(async (callback) => callback({
    b2bCustomer: m.customer, b2bUnsubscribeToken: m.token, b2bMarketingPreferenceEvent: m.event, $queryRaw: m.query,
  }));
  m.query.mockResolvedValue([{ id: 'one' }]);
  m.customer.findUniqueOrThrow.mockImplementation(async () => ({ id: 'one', marketingEmailsEnabled: enabled }));
  m.customer.update.mockImplementation(async ({ data }) => { enabled = data.marketingEmailsEnabled; return { id: 'one', ...data }; });
  m.token.findUnique.mockResolvedValue({ customerId: 'one', expiresAt: null });
});

describe('B2B marketing preferences and public opt-out', () => {
  it('hashes the bearer token and makes repeated unsubscription idempotent', async () => {
    await unsubscribeMarketing(rawToken, 'EMAIL_LINK');
    await unsubscribeMarketing(rawToken, 'EMAIL_LINK');
    expect(m.token.findUnique).toHaveBeenCalledWith({ where: { tokenHash: hashToken(rawToken) } });
    expect(enabled).toBe(false);
    expect(m.event.create).toHaveBeenCalledTimes(1);
    expect(m.event.create).toHaveBeenCalledWith({ data: expect.objectContaining({ source: 'EMAIL_LINK', enabled: false }) });
  });
  it.each(['missing', 'expired', 'malformed'])('rejects a %s token without changing preferences', async (kind) => {
    if (kind === 'missing') m.token.findUnique.mockResolvedValue(null);
    if (kind === 'expired') m.token.findUnique.mockResolvedValue({ customerId: 'one', expiresAt: new Date(0) });
    await expect(unsubscribeMarketing(kind === 'malformed' ? 'bad' : rawToken, 'EMAIL_LINK')).rejects.toThrow('no es válido');
    expect(m.customer.update).not.toHaveBeenCalled();
  });
  it('shows a confirmation without changing preferences when an email link is opened', async () => {
    const url = `https://tcg.example/b2b/baja?token=${rawToken}`;
    const get = await GET(new NextRequest(url));
    expect(get.status).toBe(200);
    expect(get.headers.get('Cache-Control')).toBe('no-store');
    expect(get.headers.get('Content-Security-Policy')).toContain("form-action 'self'");
    const html = await get.text();
    expect(html).toContain('Confirmar baja');
    expect(html).toContain('method="post" action="/b2b/baja"');
    expect(html).toContain(`name="token" value="${rawToken}"`);
    expect(enabled).toBe(true);
    expect(m.transaction).not.toHaveBeenCalled();
  });
  it('unsubscribes only after manual confirmation and accepts repeated submissions', async () => {
    const request = () => new NextRequest('https://tcg.example/b2b/baja', {
      method: 'POST', body: new URLSearchParams({ token: rawToken, confirm: 'unsubscribe' }),
    });
    const post = await POST(request());
    expect(post.status).toBe(200);
    expect(await post.text()).toContain('Tu baja se ha registrado');
    expect((await POST(request())).status).toBe(200);
    expect(enabled).toBe(false);
    expect(m.event.create).toHaveBeenCalledTimes(1);
    expect(m.event.create).toHaveBeenCalledWith({ data: expect.objectContaining({ source: 'EMAIL_LINK' }) });
  });
  it.each(['urlencoded', 'multipart'])('supports RFC 8058 one-click POST with %s encoding', async (encoding) => {
    const body = encoding === 'multipart' ? new FormData() : new URLSearchParams();
    body.set('List-Unsubscribe', 'One-Click');
    const post = await POST(new NextRequest(`https://tcg.example/b2b/baja?token=${rawToken}`, {
      method: 'POST', body,
    }));
    expect(post.status).toBe(200);
    expect(enabled).toBe(false);
    expect(m.event.create).toHaveBeenCalledWith({ data: expect.objectContaining({ source: 'EMAIL_CLIENT' }) });
  });
  it('rejects invalid confirmation requests without changing preferences', async () => {
    const invalidLink = await GET(new NextRequest('https://tcg.example/b2b/baja?token=invalid'));
    expect(invalidLink.status).toBe(400);
    expect(await invalidLink.text()).not.toContain('Confirmar baja');
    const missingConfirmation = await POST(new NextRequest('https://tcg.example/b2b/baja', {
      method: 'POST', body: new URLSearchParams({ token: rawToken }),
    }));
    expect(missingConfirmation.status).toBe(400);
    expect(enabled).toBe(true);
    expect(m.transaction).not.toHaveBeenCalled();
  });
  it.each(['missing', 'expired'])('rejects a confirmed form with a %s token', async (kind) => {
    m.token.findUnique.mockResolvedValue(kind === 'missing' ? null : { customerId: 'one', expiresAt: new Date(0) });
    const response = await POST(new NextRequest('https://tcg.example/b2b/baja', {
      method: 'POST', body: new URLSearchParams({ token: rawToken, confirm: 'unsubscribe' }),
    }));
    expect(response.status).toBe(400);
    expect(enabled).toBe(true);
    expect(m.customer.update).not.toHaveBeenCalled();
    expect(m.event.create).not.toHaveBeenCalled();
  });
  it('requires documented explicit consent to reactivate and preserves previous unsubscribe dates', async () => {
    enabled = false;
    await expect(changeMarketingPreference('one', { enabled: true, reason: 'Quiere recibir noticias' }, 'admin:test')).rejects.toThrow('consentimiento');
    await changeMarketingPreference('one', { enabled: true, legalBasis: 'EXPLICIT_CONSENT',
      reason: 'Nuevo consentimiento recibido; referencia documental 123' }, 'admin:test');
    expect(m.event.create).toHaveBeenCalledWith({ data: expect.objectContaining({
      enabled: true, actor: 'admin:test', source: 'ADMIN', legalBasis: 'EXPLICIT_CONSENT',
    }) });
    expect(m.customer.update.mock.calls[0][0].data).not.toHaveProperty('marketingUnsubscribedAt');
  });
  it('denies preference changes without admin authorization', async () => {
    m.authenticated.mockReturnValue(false);
    const response = await PUT(new NextRequest('https://tcg.example/api/admin/b2b/customers/one/marketing', { method: 'PUT' }),
      { params: Promise.resolve({ id: 'one' }) });
    expect(response.status).toBe(401);
    expect(m.transaction).not.toHaveBeenCalled();
  });
  it('continues sending transactional emails after a marketing unsubscribe', async () => {
    await unsubscribeMarketing(rawToken, 'EMAIL_LINK');
    vi.stubEnv('SMTP_HOST', 'smtp.example');
    vi.stubEnv('SMTP_PORT', '587');
    vi.stubEnv('SMTP_USER', 'test');
    vi.stubEnv('SMTP_PASSWORD', 'test');
    Reflect.set(globalThis, '_tcgMailer', { transporter: null });
    try {
      await sendB2bAccountReadyEmail({ email: 'buyer@example.com', contactName: 'Buyer', companyName: 'Card Shop', loginUrl: 'https://tcg.example/b2b/login' });
      expect(m.sendMail).toHaveBeenCalledWith(expect.objectContaining({ to: 'buyer@example.com' }));
    } finally { vi.unstubAllEnvs(); Reflect.deleteProperty(globalThis, '_tcgMailer'); }
  });
});
