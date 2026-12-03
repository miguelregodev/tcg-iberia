/**
 * POST /api/password-reset/validate   { token }
 *
 * Lets the reset page decide whether to show the form. The token travels in
 * the body (never the URL). 410 for unknown, expired, used or revoked tokens.
 */

import { NextRequest, NextResponse } from 'next/server';
import { captureServerError } from '@/lib/observability/sentry';
import { getClientIp, isSameOriginRequest } from '@/lib/security/request';
import {
  PASSWORD_RESET_INVALID_LINK_MESSAGE,
  PASSWORD_RESET_RATE_LIMIT_MESSAGE,
} from '@/lib/password-reset/constants';
import { isTokenAttemptRateLimited, recordPasswordResetAttempt } from '@/lib/password-reset/rate-limit';
import { findValidResetToken } from '@/lib/password-reset/service';

const NO_STORE = { 'Cache-Control': 'no-store' };

function json(body: Record<string, unknown>, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) {
    return json({ error: 'Solicitud no permitida.' }, 403);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Solicitud inválida.' }, 400);
  }

  const ipAddress = getClientIp(request);

  try {
    if (await isTokenAttemptRateLimited(ipAddress)) {
      return json({ error: PASSWORD_RESET_RATE_LIMIT_MESSAGE }, 429);
    }

    const record = await findValidResetToken((body as { token?: unknown } | null)?.token);
    if (!record) {
      await recordPasswordResetAttempt({ kind: 'TOKEN', ipAddress, success: false });
      return json({ error: PASSWORD_RESET_INVALID_LINK_MESSAGE }, 410);
    }

    return json({ valid: true });
  } catch (error) {
    captureServerError({ error, module: 'password_reset_validate_api', request });
    return json({ error: 'No se ha podido comprobar el enlace. Inténtalo de nuevo más tarde.' }, 500);
  }
}
