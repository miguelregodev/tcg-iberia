import { randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createAdminSessionToken } from '@/lib/admin-auth';

const databaseUrl = process.env.TCG_TEST_DATABASE_URL;

describe.skipIf(!databaseUrl)('Multi-TCG catalogue on isolated PostgreSQL', () => {
  const suffix = randomUUID();
  const query = `ridge ${suffix.split('-')[0]}`;
  const productIds = new Map<string, string>();
  const adminPassword = 'catalog-integration-only';
  const adminCookie = `tcg_admin_auth=${createAdminSessionToken(adminPassword)}`;
  let db: typeof import('@/lib/db')['db'];
  let customerId: string | undefined;
  let addedGameId: string | undefined;
  let wholesaleCookie: string;

  const request = (path: string, method = 'GET', body?: object, cookie?: string) =>
    new NextRequest(`http://localhost${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(cookie && { Cookie: cookie }) },
      ...(body && { body: JSON.stringify(body) }),
    });

  beforeAll(async () => {
    const url = new URL(databaseUrl!);
    if (url.hostname !== '127.0.0.1' || url.pathname !== '/tcg_multi_test') {
      throw new Error('TCG_TEST_DATABASE_URL must target the isolated local tcg_multi_test database.');
    }
    vi.stubEnv('DATABASE_URL', databaseUrl);
    vi.stubEnv('ADMIN_PASSWORD', adminPassword);
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://catalog.example.test');
    ({ db } = await import('@/lib/db'));
    const { POST } = await import('@/app/api/admin/products/route');
    const invalid = await POST(request('/api/admin/products', 'POST',
      { name: `${query} missing game`, description: 'Catalogue fixture', price: 150, stock: 1 }, adminCookie));
    expect(invalid.status).toBe(400);
    const rows = [
      { tcgId: 'pokemon', reference: 'pokemon', type: 'Booster Box', language: 'JAPANESE', stock: 5, b2bPrice: 121 },
      { tcgId: 'one-piece', reference: 'one-piece', type: 'Booster Box', language: 'JAPANESE', stock: 4, b2bPrice: 121, b2bPriceNoShrink: 108.9, noShrinkStock: 2 },
      { tcgId: 'one-piece', reference: 'one-piece-english', type: 'Booster Box', language: 'ENGLISH', stock: 0, b2bPriceNoShrink: 108.9, noShrinkStock: 3 },
      { tcgId: 'one-piece', reference: 'one-piece-hidden', type: 'Booster Box', language: 'KOREAN', stock: 10, b2bPrice: 121, visible: false },
      { tcgId: 'dragon-ball', reference: 'dragon-ball', type: 'Booster Pack', language: 'ENGLISH', stock: 5 },
      { tcgId: 'disney-lorcana', reference: 'disney-lorcana', type: 'Booster Pack', language: 'ENGLISH', stock: 3 },
      { tcgId: 'yu-gi-oh', reference: 'yu-gi-oh', type: 'Booster Box', language: 'SPANISH', stock: 2 },
      { tcgId: 'pokemon', reference: 'mystery-pokemon', type: 'Mystery', language: 'JAPANESE', stock: 2, b2bPrice: 50 },
      { tcgId: 'pokemon', reference: 'mystery-pokemon-english', type: 'Mystery', language: 'ENGLISH', stock: 0, b2bPrice: 50 },
      { tcgId: 'disney-lorcana', reference: 'mystery-lorcana', type: 'Mystery', language: 'ENGLISH', stock: 0, b2bPrice: 50 },
      { tcgId: 'one-piece', reference: 'mystery-one-piece', type: 'Mystery', language: 'ENGLISH', stock: 0, b2bPriceNoShrink: 40, noShrinkStock: 2 },
    ];
    for (const { reference, ...row } of rows) {
      const response = await POST(request('/api/admin/products', 'POST',
        { name: `${query} ${reference}`, description: 'Catalogue fixture', price: 150, ...row }, adminCookie));
      expect(response.status).toBe(201);
      const product = await response.json();
      productIds.set(reference, product.id);
      expect(product.tcgId).toBe(row.tcgId);
    }
    const customer = await db.b2bCustomer.create({
      data: {
        email: `${suffix}@catalog.example.test`, status: 'ACTIVE', companyName: 'Catalog test',
        vatNumber: 'B12345678', activity: 'ONLINE_STORE', shippingAddress: 'Test',
        contactName: 'Test', phone: '600000000',
      },
    });
    customerId = customer.id;
    const { createB2bSession } = await import('@/lib/b2b/session');
    wholesaleCookie = `b2b_session=${await createB2bSession(customerId, new NextResponse())}`;
  });

  afterAll(async () => {
    if (db) {
      const ids = [...productIds.values()];
      if (customerId) await db.b2bCustomer.delete({ where: { id: customerId } });
      await db.b2bInventoryMovement.deleteMany({ where: { productId: { in: ids } } });
      await db.product.deleteMany({ where: { id: { in: ids } } });
      if (addedGameId) await db.tcg.delete({ where: { id: addedGameId } });
      await db.$disconnect();
    }
    vi.unstubAllEnvs();
  });

  it('combines category, TCG, language and search without mixing games or losing totals between pages', async () => {
    const { GET } = await import('@/app/api/search/route');
    const search = async (filters: Record<string, string>) =>
      (await GET(request(`/api/search?${new URLSearchParams({ q: query, ...filters })}`))).json();
    for (const [category, tcg, language] of [
      ['booster-boxes', 'pokemon', 'JAPANESE'],
      ['booster-boxes', 'one-piece', 'JAPANESE'],
      ['booster-packs', 'dragon-ball', 'ENGLISH'],
      ['booster-boxes', 'yu-gi-oh', 'SPANISH'],
    ]) {
      expect(await search({ category, tcg, language })).toMatchObject({
        total: 1, products: [{ id: productIds.get(tcg), tcg: { slug: tcg }, language }],
      });
    }
    expect(await search({ category: 'booster-packs', tcg: 'one-piece' })).toMatchObject({ products: [], total: 0 });
    const filters = { category: 'booster-boxes', language: 'JAPANESE', limit: '1' };
    const first = await search(filters);
    const second = await search({ ...filters, offset: '1' });
    expect(first.total).toBe(2);
    expect(second.total).toBe(2);
    expect(new Set([first.products[0].id, second.products[0].id])).toEqual(new Set([productIds.get('pokemon'), productIds.get('one-piece')]));
  });

  it('offers languages that have listed products and keeps wholesale No Shrink independent and authenticated', async () => {
    const { GET } = await import('@/app/api/products/facets/route');
    const path = '/api/products/facets?category=booster-boxes';
    const retail = await (await GET(request(path))).json();
    expect(retail.find((game: { slug: string }) => game.slug === 'one-piece')?.languages).toEqual(['ENGLISH', 'JAPANESE']);
    expect(retail).toContainEqual({ slug: 'yu-gi-oh', name: 'Yu-Gi-Oh', languages: ['SPANISH'] });
    expect((await GET(request(`${path}&b2b=1`))).status).toBe(401);
    const wholesale = await (await GET(request(`${path}&b2b=1`, 'GET', undefined, wholesaleCookie))).json();
    expect(wholesale.find((game: { slug: string }) => game.slug === 'one-piece')?.languages.sort()).toEqual(['ENGLISH', 'JAPANESE']);
    expect(wholesale.some((game: { slug: string }) => game.slug === 'yu-gi-oh')).toBe(false);

    const { getWholesaleCatalog } = await import('@/lib/b2b/catalog');
    const result = await getWholesaleCatalog({ category: 'booster-boxes', tcg: 'one-piece', language: 'ENGLISH', q: query });
    const id = productIds.get('one-piece-english')!;
    expect(result.products).toMatchObject([{ id, stock: 0, b2bPrice: null }]);
    expect(result.prices[id]).toEqual({ stock: 0, noShrinkStock: 3, b2bPrice: null, b2bPriceNoShrink: 90 });
  });

  it('only offers Mystery Pack games and languages that have stock in the visitor channel', async () => {
    const { GET } = await import('@/app/api/products/facets/route');
    const path = '/api/products/facets?category=mystery-packs';
    const retail = await (await GET(request(path))).json();
    expect(retail.filter((game: { slug: string }) => ['pokemon', 'disney-lorcana', 'one-piece'].includes(game.slug)))
      .toEqual([expect.objectContaining({ slug: 'pokemon', languages: ['JAPANESE'] })]);
    const wholesale = await (await GET(request(`${path}&b2b=1`, 'GET', undefined, wholesaleCookie))).json();
    expect(wholesale.find((game: { slug: string }) => game.slug === 'one-piece')?.languages).toEqual(['ENGLISH']);
    expect(wholesale.some((game: { slug: string }) => game.slug === 'disney-lorcana')).toBe(false);
  });

  it('uses XML-safe canonical catalogue URLs and excludes hidden and wholesale-only sections', async () => {
    const { GET } = await import('@/app/sitemap.xml/route');
    const response = await GET();
    expect(response.headers.get('Content-Type')).toContain('application/xml');
    const xml = await response.text();
    expect(xml).toContain('<loc>https://catalog.example.test/booster-boxes/one-piece/japanese</loc>');
    expect(xml).toContain('<loc>https://catalog.example.test/booster-boxes/yu-gi-oh/spanish</loc>');
    expect(xml).not.toContain('/booster-boxes/yugi-oh');
    expect(xml).toContain('<loc>https://catalog.example.test/booster-boxes?language=JAPANESE</loc>');
    expect(xml).not.toContain('tcg=');
    expect(xml).not.toContain('/booster-boxes/one-piece/korean');
    expect(xml).toContain('<loc>https://catalog.example.test/mystery-packs/pokemon/japanese</loc>');
    expect(xml).not.toContain('/mystery-packs/pokemon/english');
    expect(xml).not.toContain('/mystery-packs/disney-lorcana');
    expect(xml).not.toContain('/b2b-catalog');
  });

  it('does not let admins reuse the old Yu-Gi-Oh slug for a separate game', async () => {
    const { POST } = await import('@/app/api/admin/tcgs/route');
    const response = await POST(request('/api/admin/tcgs', 'POST',
      { name: 'Other Game', slug: 'yugi-oh' }, adminCookie));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: expect.stringContaining('yu-gi-oh') });
  });

  it('persists no language for 3D products on create and update and exposes no facets', async () => {
    const { POST } = await import('@/app/api/admin/products/route');
    const { PUT } = await import('@/app/api/admin/products/[id]/route');
    const { GET: getFacets } = await import('@/app/api/products/facets/route');
    const input = { name: `${query} 3d`, description: '3D fixture', stock: 1, price: 25, tcgId: 'pokemon', type: '3D' };
    const created = await POST(request('/api/admin/products', 'POST', { ...input, language: 'SPANISH' }, adminCookie));
    expect(created.status).toBe(201);
    const { id, language } = await created.json();
    productIds.set('3d', id);
    expect(language).toBe('NONE');
    const updated = await PUT(request(`/api/admin/products/${id}`, 'PUT', { ...input, language: 'JAPANESE' }, adminCookie),
      { params: Promise.resolve({ id }) });
    expect(updated.status).toBe(200);
    expect(await updated.json()).toMatchObject({ type: '3D', language: 'NONE' });
    expect(await (await getFacets(request('/api/products/facets?category=3d'))).json()).toEqual([]);
  });

  it('changes an existing product to a new TCG, then hides it on deactivation without removing it', async () => {
    const { POST, PATCH } = await import('@/app/api/admin/tcgs/route');
    const { PUT } = await import('@/app/api/admin/products/[id]/route');
    const { GET: getProduct } = await import('@/app/api/products/[slug]/route');
    const { GET: getFacets } = await import('@/app/api/products/facets/route');
    const slug = `new-game-${suffix}`;
    const response = await POST(request('/api/admin/tcgs', 'POST', { name: 'New Game', slug }, adminCookie));
    expect(response.status).toBe(201);
    const game = await response.json();
    addedGameId = game.id;
    const id = productIds.get('disney-lorcana')!;
    const product = await db.product.findUniqueOrThrow({ where: { id } });
    const update = await PUT(request(`/api/admin/products/${id}`, 'PUT', {
      name: product.name, description: product.description, price: Number(product.price),
      stock: product.stock, type: product.type, language: product.language, tcgId: game.id,
    }, adminCookie), { params: Promise.resolve({ id }) });
    expect(update.status).toBe(200);
    expect(await update.json()).toMatchObject({ id, tcgId: game.id, stock: product.stock });
    const facetsPath = '/api/products/facets?category=booster-packs';
    expect(await (await getFacets(request(facetsPath))).json()).toContainEqual({ name: 'New Game', slug, languages: ['ENGLISH'] });
    expect((await PATCH(request('/api/admin/tcgs', 'PATCH', { id: game.id, active: false }, adminCookie))).status).toBe(200);
    expect(await (await getFacets(request(facetsPath))).json()).not.toContainEqual(expect.objectContaining({ slug }));
    expect((await getProduct(request(`/api/products/${product.slug}`), { params: Promise.resolve({ slug: product.slug }) })).status).toBe(404);
    expect(await db.product.findUnique({ where: { id } })).toMatchObject({ tcgId: game.id, slug: product.slug });
  });
});
