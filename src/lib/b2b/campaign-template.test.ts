import { afterEach, describe, expect, it, vi } from 'vitest';
import { publicCampaignUrl, renderCampaignEmail, sanitizeCampaignBody } from './campaign-template';
import { restockCampaignBody } from './campaign-defaults';

afterEach(() => vi.unstubAllEnvs());

describe('commercial email rendering', () => {
  it('ships a restock template that survives sanitization and links to the B2B catalog', () => {
    const body = restockCampaignBody('https://tcg.example/');
    expect(sanitizeCampaignBody(body)).toBe(body);
    expect(body).toContain('href="https://tcg.example/b2b-catalog"');
    expect(restockCampaignBody('')).not.toContain('<a ');
    const { html } = renderCampaignEmail({
      subject: 'Restock', bodyHtml: body, origin: 'https://tcg.example',
      unsubscribeUrl: 'https://tcg.example/b2b/baja?token=unique', products: [],
    });
    expect(html).toContain('reposición de stock');
  });
  it('only permits same-origin localhost assets for explicit development previews', () => {
    vi.stubEnv('NODE_ENV', 'development');
    const origin = 'http://localhost:3137';
    expect(publicCampaignUrl('/images/logo.png', origin, true)).toBe(`${origin}/images/logo.png`);
    expect(() => publicCampaignUrl('/images/logo.png', origin)).toThrow('HTTPS');
    expect(() => publicCampaignUrl('http://127.0.0.1:3137/image.jpg', origin, true)).toThrow('HTTPS');
    expect(() => publicCampaignUrl('http://cdn.example/image.jpg', origin, true)).toThrow('HTTPS');
    vi.stubEnv('NODE_ENV', 'production');
    expect(() => publicCampaignUrl('/images/logo.png', origin, true)).toThrow('HTTPS');
  });
  it('preserves basic formatting but strips scripts, event handlers, remote embeds and unsafe links', () => {
    const sanitized = sanitizeCampaignBody('<p onclick="alert(1)">Hola <strong>tienda</strong><br/><a href="https://example.com">Catálogo</a></p><script>alert(1)</script><img src=x onerror=alert(1)><a href="javascript:alert(1)">Mal</a>');
    expect(sanitized).toContain('<strong>tienda</strong>');
    expect(sanitized).toContain('href="https://example.com/"');
    expect(sanitized).toContain('<br');
    expect(sanitized).not.toMatch(/script|onclick|onerror|<img|javascript:/i);
  });
  it('rejects encoded script schemes, drops supplied styles, and preserves link query parameters across rendering', () => {
    const body = sanitizeCampaignBody('<p style="background:url(javascript:alert(1))">R&amp;D <a href="https://example.com/?a=1&amp;b=2">Ver</a><a href="javascript&#58;alert(1)">Mal</a></p>');
    const email = renderCampaignEmail({
      subject: 'Novedades', bodyHtml: body, origin: 'https://tcg.example',
      unsubscribeUrl: 'https://tcg.example/b2b/baja', products: [],
    });
    expect(email.html).toContain('href="https://example.com/?a=1&amp;b=2"');
    expect(email.html).not.toContain('javascript');
    expect(email.text).toContain('R&D');
  });
  it('renders only names and HTTPS images, with branding and a recipient-specific opt-out', () => {
    const result = renderCampaignEmail({
      subject: 'Novedades', bodyHtml: '<p>Hola</p>', origin: 'https://tcg.example',
      unsubscribeUrl: 'https://tcg.example/b2b/baja?token=unique',
      products: [{ id: 'one', name: 'Caja <especial>', imageUrl: 'https://cdn.example/box.jpg' }],
    });
    expect(result.html).toContain('TCG Iberia · B2B');
    expect(result.html).toContain('alt="Caja &lt;especial&gt;"');
    expect(result.html).toContain('max-width:260px');
    expect(result.html).toContain('https://tcg.example/b2b/baja?token=unique');
    expect(result.html).not.toMatch(/precio|stock|€/i);
    expect(result.text).toContain('Caja <especial>');
  });
  it('uses the same shared branded shell as B2B order confirmation emails', () => {
    const { html } = renderCampaignEmail({
      subject: 'Novedades para clientes B2B', bodyHtml: '<p>Hola</p>',
      origin: 'https://tcg.example', unsubscribeUrl: 'https://tcg.example/b2b/baja?token=unique',
      products: [{ id: 'one', name: 'Caja', imageUrl: 'https://cdn.example/box.jpg' }],
    });

    expect(html).toContain('background:linear-gradient(135deg, #DC2626 0%, #B91C1C 100%)');
    expect(html).toContain('border-radius:16px');
    expect(html).toContain('TCG Iberia · B2B');
    expect(html).toContain('Departamento comercial B2B');
    expect(html).toContain('border:1px solid #E5E7EB;border-radius:10px;background:#FFFFFF');
    expect(html).toContain('¿No quieres seguir recibiendo nuestras comunicaciones comerciales?');
    expect(html).toContain('href="https://tcg.example/b2b/baja?token=unique"');
  });
  it('links each featured product to its B2B page and skips the button for legacy snapshots', () => {
    const { html, text } = renderCampaignEmail({
      subject: 'Novedades', bodyHtml: '<p>Hola</p>', origin: 'https://tcg.example',
      unsubscribeUrl: 'https://tcg.example/b2b/baja?token=unique',
      products: [
        { id: 'one', name: 'Caja', slug: 'caja especial', imageUrl: 'https://cdn.example/box.jpg' },
        { id: 'two', name: 'Sobre', imageUrl: 'https://cdn.example/pack.jpg' },
      ],
    });

    expect(html).toContain('href="https://tcg.example/b2b/product/caja%20especial"');
    expect(html).toContain('href="https://tcg.example/b2b-catalog"');
    expect(html).toContain('>Ver catálogo B2B</a>');
    expect(text).toContain('Ver catálogo B2B: https://tcg.example/b2b-catalog');
    expect(html.match(/>Ver producto</g)).toHaveLength(1);
    expect(text).toContain('Caja: https://tcg.example/b2b/product/caja%20especial');
    expect(text).toContain('\nSobre\n');
  });
  it('omits the product grid if nothing is featured and rejects non-HTTPS images', () => {
    const base = { subject: 'Hola', bodyHtml: '<p>Mensaje</p>', origin: 'https://tcg.example', unsubscribeUrl: 'https://tcg.example/b2b/baja' };
    expect(renderCampaignEmail({ ...base, products: [] }).html).not.toContain('max-width:260px');
    expect(() => renderCampaignEmail({ ...base, products: [
      { id: 'one', name: 'Caja', imageUrl: 'http://example.com/box.jpg' },
    ] })).toThrow('HTTPS');
  });
  it('uses the existing storefront image optimizer for Supabase catalog images', () => {
    const { html } = renderCampaignEmail({
      subject: 'Novedades', bodyHtml: '<p>Hola</p>', origin: 'https://tcg.example',
      unsubscribeUrl: 'https://tcg.example/b2b/baja',
      products: [{ id: 'one', name: 'Caja', imageUrl: 'https://test.supabase.co/storage/v1/object/public/products/caja.jpg' }],
    });
    expect(html).toContain('https://tcg.example/_next/image?url=https%3A%2F%2Ftest.supabase.co');
    expect(html).toContain('w=384&amp;q=75');
    expect(html).toContain('<!--[if mso]>');
  });
});
