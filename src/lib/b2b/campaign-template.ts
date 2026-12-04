import { FilterXSS, friendlyAttrValue } from 'xss';
import type { B2bCampaignProduct } from '@/types';
import { getR2ImageOrigin } from '@/lib/products/image-origin';
import { escapeHtml, renderB2bEmailShell } from './emails';
import { B2bServiceError } from './errors';

export function sanitizeCampaignBody(html: string): string {
  return new FilterXSS({
    whiteList: { p: [], br: [], strong: [], b: [], a: ['href'] },
    stripIgnoreTag: true,
    stripIgnoreTagBody: ['script', 'style', 'iframe', 'object', 'textarea', 'noscript'],
    onTagAttr: (tag, name, value) => {
      if (tag !== 'a' || name !== 'href') return;
      try {
        const url = new URL(friendlyAttrValue(value.replace(/&amp;/gi, '&')));
        return ['https:', 'http:', 'mailto:'].includes(url.protocol)
          ? `href="${escapeHtml(url.href)}"` : '';
      } catch {
        return '';
      }
    },
  }).process(html);
}

export function publicCampaignUrl(value: string, origin: string, preview = false): string {
  let url: URL;
  try {
    url = new URL(value, origin);
  } catch {
    throw new B2bServiceError('Revisa las imágenes y NEXT_PUBLIC_APP_URL: deben usar una URL pública HTTPS válida.', 400);
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  const localPreview = preview && process.env.NODE_ENV === 'development' && local &&
    url.origin === new URL(origin).origin && ['http:', 'https:'].includes(url.protocol);
  if (url.username || url.password || (!localPreview && (url.protocol !== 'https:' || local))) {
    throw new B2bServiceError(`Las imágenes y los enlaces comerciales requieren una URL pública HTTPS (recibido: ${url.protocol}//${url.host}). Revisa las imágenes y NEXT_PUBLIC_APP_URL.`, 400);
  }
  return url.href;
}

function emailImageUrl(value: string, origin: string, preview = false): string {
  const image = new URL(publicCampaignUrl(value, origin, preview));
  // Reuse the storefront optimizer for its configured hosts and local assets.
  if (image.origin === origin || image.hostname.endsWith('.supabase.co') || image.origin === getR2ImageOrigin()) {
    const source = image.origin === origin ? `${image.pathname}${image.search}` : image.href;
    return `${origin}/_next/image?url=${encodeURIComponent(source)}&w=384&q=75`;
  }
  return image.href;
}

function productUrl(product: B2bCampaignProduct, origin: string, preview = false): string | null {
  return product.slug
    ? publicCampaignUrl(`/b2b/product/${encodeURIComponent(product.slug)}`, origin, preview)
    : null;
}

export function renderCampaignEmail(input: {
  subject: string; bodyHtml: string; products: B2bCampaignProduct[];
  origin: string; unsubscribeUrl: string;
  preview?: boolean;
}): { html: string; text: string } {
  const links = input.products.map((product) => productUrl(product, input.origin, input.preview));
  const catalogUrl = publicCampaignUrl('/b2b-catalog', input.origin, input.preview);
  const cards = input.products.map((product, index) => `${index % 2 === 0 ? '<!--[if mso]><table role="presentation" width="536"><tr><![endif]-->' : ''}
    <!--[if mso]><td width="268" valign="top"><![endif]-->
    <table role="presentation" width="260" cellpadding="0" cellspacing="0" style="display:inline-table;width:100%;max-width:260px;vertical-align:top;margin:0 4px 16px;border:1px solid #E5E7EB;border-radius:10px;background:#FFFFFF;">
    <tr><td align="center" style="padding:12px 12px 0;"><img src="${escapeHtml(emailImageUrl(product.imageUrl || '/images/logo.png', input.origin, input.preview))}" width="200" alt="${escapeHtml(product.name)}" style="display:block;width:100%;max-width:200px;height:auto;border:0;" /></td></tr>
    <tr><td align="center" style="padding:12px 8px ${links[index] ? '12px' : '16px'};font-family:'Inter',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Oxygen,Ubuntu,sans-serif;font-size:14px;line-height:1.5;color:#111827;">${escapeHtml(product.name)}</td></tr>
    ${links[index] ? `<tr><td align="center" style="padding:0 12px 16px;"><table role="presentation" cellpadding="0" cellspacing="0"><tr><td align="center" bgcolor="#DC2626" style="border-radius:8px;background:#DC2626;"><a href="${escapeHtml(links[index]!)}" aria-label="Ver producto: ${escapeHtml(product.name)}" style="display:inline-block;padding:10px 20px;font-family:'Inter',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Oxygen,Ubuntu,sans-serif;font-size:14px;font-weight:600;line-height:1.2;color:#FFFFFF;text-decoration:none;border-radius:8px;">Ver producto</a></td></tr></table></td></tr>` : ''}</table>
    <!--[if mso]></td><![endif]-->${index % 2 === 1 || index === input.products.length - 1 ? '<!--[if mso]></tr></table><![endif]-->' : ''}`).join('');
  const body = sanitizeCampaignBody(input.bodyHtml)
    .replace(/<p>/g, '<p style="margin:0 0 12px 0;font-family:\'Inter\',-apple-system,BlinkMacSystemFont,\'Segoe UI\',Roboto,Oxygen,Ubuntu,sans-serif;font-size:15px;line-height:1.6;color:#111827;">')
    .replace(/<a /g, '<a style="color:#DC2626;text-decoration:none;" ');
  const content = `
    <tr>
      <td style="padding:24px 32px 16px;font-family:'Inter',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Oxygen,Ubuntu,sans-serif;font-size:15px;line-height:1.6;color:#111827;">
        ${body}
      </td>
    </tr>
    ${cards ? `<tr><td style="padding:0 32px 16px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">${cards}</td></tr></table></td></tr>` : ''}
    <tr>
      <td align="center" style="padding:8px 32px 24px;">
        <table role="presentation" cellpadding="0" cellspacing="0"><tr><td align="center" bgcolor="#DC2626" style="border-radius:8px;background:#DC2626;">
          <a href="${escapeHtml(catalogUrl)}" style="display:inline-block;padding:14px 32px;font-family:'Inter',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Oxygen,Ubuntu,sans-serif;font-size:15px;font-weight:600;line-height:1.2;color:#FFFFFF;text-decoration:none;border-radius:8px;">Ver catálogo B2B</a>
        </td></tr></table>
      </td>
    </tr>
    <tr>
      <td style="padding:16px 32px 24px;font-family:'Inter',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Oxygen,Ubuntu,sans-serif;font-size:12px;line-height:1.6;color:#6B7280;">
        ¿No quieres seguir recibiendo nuestras comunicaciones comerciales?
        <a href="${escapeHtml(input.unsubscribeUrl)}" style="color:#DC2626;text-decoration:underline;font-weight:600;">Date de baja aquí.</a>
      </td>
    </tr>`;
  const html = renderB2bEmailShell(input.subject, content);
  const plain = new FilterXSS({ whiteList: {}, stripIgnoreTag: true }).process(
    body.replace(/<\/p>/g, '\n\n').replace(/<br\s*\/?>/g, '\n'));
  const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" };
  const message = plain.replace(/&(amp|lt|gt|quot|#39);/g, (_, entity: string) => entities[entity]);
  return { html, text: `${message}\n\n${input.products.map((p, i) => (links[i] ? `${p.name}: ${links[i]}` : p.name)).join('\n')}\n\nVer catálogo B2B: ${catalogUrl}\n\nTCG Iberia\nBaja de comunicaciones comerciales: ${input.unsubscribeUrl}` };
}
