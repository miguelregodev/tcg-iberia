import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  authenticated: vi.fn(), prepare: vi.fn(), queue: vi.fn(), summary: vi.fn(),
  process: vi.fn(), retry: vi.fn(), render: vi.fn(), customers: vi.fn(), products: vi.fn(), campaigns: vi.fn(),
}));
vi.mock('@/lib/db', () => ({ db: {
  b2bCustomer: { findMany: m.customers }, b2bEmailCampaign: { findMany: m.campaigns },
  product: { findMany: m.products },
} }));
vi.mock('@/lib/b2b/admin-auth', () => ({ isAdminAuthenticated: m.authenticated, getAdminActor: () => 'admin:test' }));
vi.mock('@/lib/b2b/campaigns', () => ({
  prepareCampaign: m.prepare, queueCampaign: m.queue, campaignSummary: m.summary,
  processCampaignBatch: m.process, retryCampaignFailures: m.retry,
}));
vi.mock('@/lib/b2b/campaign-template', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/b2b/campaign-template')>(),
  renderCampaignEmail: m.render,
}));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
import { POST as create, GET as list } from './route';
import { POST as process } from './process/route';
import { GET as status, POST as retry } from './[id]/route';

beforeEach(() => {
  vi.resetAllMocks();
  m.authenticated.mockReturnValue(true);
  vi.stubEnv('NEXT_PUBLIC_APP_URL', '');
});
afterEach(() => vi.unstubAllEnvs());
const context = { params: Promise.resolve({ id: 'one' }) };
function request(body: object) {
  return new NextRequest('https://tcg.example/api/admin/b2b/campaigns', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
}
async function useRealPreview() {
  const service = await vi.importActual<typeof import('@/lib/b2b/campaigns')>('@/lib/b2b/campaigns');
  const template = await vi.importActual<typeof import('@/lib/b2b/campaign-template')>('@/lib/b2b/campaign-template');
  m.prepare.mockImplementation(service.prepareCampaign);
  m.render.mockImplementation(template.renderCampaignEmail);
  m.customers.mockResolvedValue([{ id: 'customer', email: 'buyer@example.test', status: 'ACTIVE', marketingEmailsEnabled: true }]);
}
const previewBody = {
  preview: true, subject: 'Novedades', bodyHtml: '<p>Hola</p>',
  productIds: ['one'], recipientIds: ['customer'], attachPriceList: false,
};

describe('admin campaign boundaries', () => {
  it.each([false, true])('renders a real local preview with featured products: %s', async (featured) => {
    await useRealPreview();
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'http://localhost:3000');
    m.products.mockResolvedValue(featured ? [{ id: 'one', name: 'Caja', imageUrl: '/images/logo.png' }] : []);
    const response = await create(new NextRequest('http://localhost:3137/api/admin/b2b/campaigns', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...previewBody, productIds: featured ? ['one'] : [] }),
    }));
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.html).toContain('TCG Iberia · B2B');
    if (featured) expect(data.html).toContain('http://localhost:3137/_next/image?url=%2Fimages%2Flogo.png');
    expect(data.html).not.toContain('http://localhost:3000');
    expect(data.eligible).toBe(1);
    expect(m.queue).not.toHaveBeenCalled();
    expect(m.process).not.toHaveBeenCalled();
  });
  it.each(['http://cdn.example/box.jpg', 'https://[invalid'])('returns an actionable validation error for image URL %s', async (imageUrl) => {
    await useRealPreview();
    m.products.mockResolvedValue([{ id: 'one', name: 'Caja', imageUrl }]);
    const response = await create(request(previewBody));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: expect.stringContaining('HTTPS') });
    expect(m.queue).not.toHaveBeenCalled();
    expect(m.process).not.toHaveBeenCalled();
  });
  it('only renders previews and never queues or dispatches email', async () => {
    m.prepare.mockResolvedValue({ eligibleIds: ['one'], excluded: 2 });
    m.render.mockReturnValue({ html: '<p>Vista previa</p>', text: 'Vista previa' });
    const response = await create(request({ preview: true }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ eligible: 1, excluded: 2, html: '<p>Vista previa</p>' });
    expect(m.queue).not.toHaveBeenCalled();
    expect(m.process).not.toHaveBeenCalled();
  });
  it('denies access to creation, listing, dispatch, history and retries without admin authentication', async () => {
    m.authenticated.mockReturnValue(false);
    for (const response of [
      await create(request({})), await list(request({})), await process(request({})),
      await status(request({}), context), await retry(request({}), context),
    ]) expect(response.status).toBe(401);
    expect(m.queue).not.toHaveBeenCalled();
    expect(m.process).not.toHaveBeenCalled();
    expect(m.retry).not.toHaveBeenCalled();
  });
  it('uses the server administrator identity when queueing a campaign', async () => {
    m.queue.mockResolvedValue('one');
    m.summary.mockResolvedValue({ id: 'one' });
    expect((await create(request({ actor: 'forged' }))).status).toBe(201);
    expect(m.queue).toHaveBeenCalledWith({ actor: 'forged' }, 'admin:test', expect.any(String));
  });
  it('lists unfinished campaigns separately from the last 20 so older ones can be resumed', async () => {
    m.customers.mockResolvedValue([]);
    const oldPending = { id: 'old', subject: 'Pendiente', createdAt: new Date('2026-01-01') };
    const recent = Array.from({ length: 20 }, (_, i) => ({ id: `recent-${i}`, subject: 'Reciente', createdAt: new Date() }));
    m.campaigns.mockImplementation(async (options) => options.where ? [oldPending] : recent);
    const response = await list(new NextRequest('https://tcg.example/api/admin/b2b/campaigns'));
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.campaigns).toHaveLength(20);
    expect(data.pendingCampaigns).toEqual([expect.objectContaining({ id: 'old' })]);
    expect(m.campaigns).toHaveBeenCalledWith(expect.objectContaining({
      where: { recipients: { some: { status: { in: ['PENDING', 'SENDING'] } } } },
    }));
  });
  it('requires a campaign id and processes only the selected campaign', async () => {
    expect((await process(request({}))).status).toBe(400);
    expect(m.process).not.toHaveBeenCalled();
    m.process.mockResolvedValue({ busy: false });
    expect((await process(request({ campaignId: 'one' }))).status).toBe(200);
    expect(m.process).toHaveBeenCalledWith(expect.any(String), 'one');
  });
});
