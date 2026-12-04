import { NextRequest, NextResponse } from 'next/server';
import * as Sentry from '@sentry/nextjs';
import { isValidUnsubscribeToken, unsubscribeMarketing } from '@/lib/b2b/marketing-preferences';
import { B2bServiceError } from '@/lib/b2b/errors';
import { escapeHtml } from '@/lib/b2b/emails';

function landing(message: string, status = 200, token?: string) {
  return new NextResponse(`<!doctype html><html lang="es"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>Baja comercial · TCG Iberia</title></head>
  <body style="margin:0;background:#111827;color:#F9FAFB;font-family:Arial,sans-serif;line-height:1.6;">
  <main style="max-width:560px;margin:10vh auto;padding:24px;"><img src="/images/logo.png" width="160" alt="TCG Iberia"/>
  <h1>Comunicaciones comerciales B2B</h1><p>${escapeHtml(message)}</p>
  ${token ? `<form method="post" action="/b2b/baja" style="margin:24px 0;">
  <input type="hidden" name="token" value="${escapeHtml(token)}"/>
  <button type="submit" name="confirm" value="unsubscribe" style="padding:12px 20px;background:#FBBF24;color:#111827;border:0;border-radius:6px;font-size:16px;font-weight:bold;cursor:pointer;">Confirmar baja</button>
  </form>` : ''}
  <p>Esta preferencia no afecta a los correos de pedidos, facturas, pagos ni gestión de tu cuenta.</p><a href="/" style="color:#FBBF24">Volver a TCG Iberia</a></main></body></html>`,
  { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow',
    'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'" } });
}

async function unsubscribe(token: string, source: 'EMAIL_LINK' | 'EMAIL_CLIENT') {
  try {
    await unsubscribeMarketing(token, source);
    return landing('Tu baja se ha registrado. Ya no recibirás comunicaciones comerciales de TCG Iberia.');
  } catch (error) {
    if (error instanceof B2bServiceError) return landing(error.message, error.status);
    // Do not log request URLs: they contain bearer tokens.
    Sentry.captureException(error, { tags: { module: 'b2b', action: 'marketing_unsubscribe' } });
    return landing('No se pudo registrar la baja. Inténtalo de nuevo más tarde.', 500);
  }
}

export function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get('token') || '';
  if (!isValidUnsubscribeToken(token)) return landing('El enlace de baja no es válido o ha caducado.', 400);
  return landing('¿Quieres dejar de recibir comunicaciones comerciales de TCG Iberia? Confirma la baja a continuación.', 200, token);
}

export async function POST(request: NextRequest) {
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return landing('Solicitud de baja no válida.', 400);
  }
  if (form.get('List-Unsubscribe') === 'One-Click') {
    return unsubscribe(request.nextUrl.searchParams.get('token') || '', 'EMAIL_CLIENT');
  }
  const token = form.get('token');
  if (form.get('confirm') === 'unsubscribe' && typeof token === 'string') {
    return unsubscribe(token, 'EMAIL_LINK');
  }
  return landing('Solicitud de baja no válida.', 400);
}
