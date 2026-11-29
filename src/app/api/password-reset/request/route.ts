/**
 * POST /api/password-reset/request   { email }
 *
 * Always answers with the same generic message (account enumeration
 * protection). Token issuance and email delivery run after the response via
 * `after()`, so response timing does not depend on whether the account exists.
 */

import { after, NextRequest, NextResponse } from 'next/server';
import { hashToken } from '@/lib/b2b/tokens';
import { captureServerError } from '@/lib/observability/sentry';
import { getClientIp, isSameOriginRequest } from '@/lib/security/request';
import {
  PASSWORD_RESET_GENERIC_MESSAGE,
  PASSWORD_RESET_INVALID_EMAIL_MESSAGE,
  PASSWORD_RESET_RATE_LIMIT_MESSAGE,
  normalizeResetEmail,
} from '@/lib/password-reset/constants';
import { isResetRequestRateLimited, recordPasswordResetAttempt } from '@/lib/password-reset/rate-limit';
import { requestPasswordReset, resolvePasswordResetAppUrl } from '@/lib/password-reset/service';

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

  const email = normalizeResetEmail((body as { email?: unknown } | null)?.email);
  if (!email) {
    return json({ error: PASSWORD_RESET_INVALID_EMAIL_MESSAGE }, 400);
  }

  const ipAddress = getClientIp(request);
  const emailHash = hashToken(email);

  try {
    if (await isResetRequestRateLimited(emailHash, ipAddress)) {
      return json({ error: PASSWORD_RESET_RATE_LIMIT_MESSAGE }, 429);
    }
    await recordPasswordResetAttempt({ kind: 'REQUEST', emailHash, ipAddress, success: true });

    const appUrl = resolvePasswordResetAppUrl(request.nextUrl.origin);
    after(() => requestPasswordReset({ email, appUrl }));
  } catch (error) {
    captureServerError({ error, module: 'password_reset_request_api', request });
    return json({ error: 'No se ha podido procesar la solicitud. Inténtalo de nuevo más tarde.' }, 500);
  }

  return json({ message: PASSWORD_RESET_GENERIC_MESSAGE });
}
