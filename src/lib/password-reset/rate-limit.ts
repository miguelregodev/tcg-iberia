/**
 * DB-backed rate limiting for the password-recovery endpoints.
 *
 * Mirrors src/lib/b2b/rate-limit.ts (sliding window over a log table) so it
 * stays correct across serverless invocations. Emails are only ever stored as
 * SHA-256 hashes.
 *
 * Policy (15-minute window):
 *  - Reset link requests: 3 per email, 10 per IP. Counted regardless of
 *    whether the account exists, so a 429 never reveals account existence.
 *  - Invalid token submissions (validate / confirm): 10 per IP.
 */

import type { PasswordResetAttemptKind } from '@prisma/client';
import { db } from '@/lib/db';

const WINDOW_MS = 15 * 60 * 1000;
export const MAX_RESET_REQUESTS_PER_EMAIL = 3;
export const MAX_RESET_REQUESTS_PER_IP = 10;
export const MAX_INVALID_TOKEN_ATTEMPTS_PER_IP = 10;

function windowStart(): Date {
  return new Date(Date.now() - WINDOW_MS);
}

export async function isResetRequestRateLimited(
  emailHash: string,
  ipAddress: string | null,
): Promise<boolean> {
  const since = windowStart();
  const [emailCount, ipCount] = await Promise.all([
    db.passwordResetAttempt.count({
      where: { kind: 'REQUEST', emailHash, createdAt: { gte: since } },
    }),
    ipAddress
      ? db.passwordResetAttempt.count({
          where: { kind: 'REQUEST', ipAddress, createdAt: { gte: since } },
        })
      : Promise.resolve(0),
  ]);
  return emailCount >= MAX_RESET_REQUESTS_PER_EMAIL || ipCount >= MAX_RESET_REQUESTS_PER_IP;
}

export async function isTokenAttemptRateLimited(ipAddress: string | null): Promise<boolean> {
  if (!ipAddress) return false;
  const failures = await db.passwordResetAttempt.count({
    where: { kind: 'TOKEN', ipAddress, success: false, createdAt: { gte: windowStart() } },
  });
  return failures >= MAX_INVALID_TOKEN_ATTEMPTS_PER_IP;
}

export async function recordPasswordResetAttempt(params: {
  kind: PasswordResetAttemptKind;
  emailHash?: string | null;
  ipAddress: string | null;
  success: boolean;
}): Promise<void> {
  await db.passwordResetAttempt.create({
    data: {
      kind: params.kind,
      emailHash: params.emailHash ?? null,
      ipAddress: params.ipAddress?.slice(0, 64) ?? null,
      success: params.success,
    },
  });
}
