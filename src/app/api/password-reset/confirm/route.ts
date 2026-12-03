/**
 * POST /api/password-reset/confirm   { token, password, confirmPassword }
 *
 * Re-validates everything server-side and atomically consumes the token,
 * updates the password and invalidates the account's sessions. Never logs
 * the token or passwords.
 */

import { NextRequest, NextResponse } from 'next/server';
import { PASSWORD_RULES_TEXT } from '@/lib/b2b/validation';
import { captureServerError } from '@/lib/observability/sentry';
import { getClientIp, isSameOriginRequest } from '@/lib/security/request';
import {
  PASSWORD_RESET_INVALID_LINK_MESSAGE,
  PASSWORD_RESET_MISMATCH_MESSAGE,
  PASSWORD_RESET_RATE_LIMIT_MESSAGE,
  PASSWORD_RESET_SUCCESS_MESSAGE,
} from '@/lib/password-reset/constants';
import { isTokenAttemptRateLimited, recordPasswordResetAttempt } from '@/lib/password-reset/rate-limit';
import { resetPassword } from '@/lib/password-reset/service';

const NO_STORE = { 'Cache-Control': 'no-store' };

function json(body: Record<string, unknown>, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) {
    return json({ error: 'Solicitud no permitida.' }, 403);
  }

  let body: { token?: unknown; password?: unknown; confirmPassword?: unknown } | null;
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

    const result = await resetPassword({
      token: body?.token,
      password: body?.password,
      confirmPassword: body?.confirmPassword,
    });

    if (!result.ok) {
      if (result.reason === 'invalid_password') return json({ error: PASSWORD_RULES_TEXT }, 400);
      if (result.reason === 'password_mismatch') return json({ error: PASSWORD_RESET_MISMATCH_MESSAGE }, 400);
      await recordPasswordResetAttempt({ kind: 'TOKEN', ipAddress, success: false });
      return json({ error: PASSWORD_RESET_INVALID_LINK_MESSAGE }, 410);
    }

    await recordPasswordResetAttempt({ kind: 'TOKEN', ipAddress, success: true });
    return json({ success: true, accountType: result.accountType, message: PASSWORD_RESET_SUCCESS_MESSAGE });
  } catch (error) {
    captureServerError({ error, module: 'password_reset_confirm_api', request });
    return json({ error: 'No se ha podido actualizar la contraseña. Inténtalo de nuevo más tarde.' }, 500);
  }
}
