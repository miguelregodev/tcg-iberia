/**
 * Password recovery service for both account types.
 *
 * Customers (`User`) and B2B customers (`B2bCustomer`) live in separate
 * tables with separate logins, so a token records which account it belongs
 * to. One email may own both kinds of account: each receives its own link.
 *
 * Token lifecycle:
 *   - 32 random bytes (base64url) from `generateRawToken()`; only the SHA-256
 *     hash is persisted. The raw token appears only in the emailed link, as a
 *     URL fragment (`#token=`) so it never reaches server logs or analytics.
 *   - Expires after PASSWORD_RESET_TOKEN_TTL_MINUTES; single use.
 *   - Issuing a new token revokes the account's previous active tokens.
 *   - Consumption is a guarded `updateMany` inside the same transaction as
 *     the password update, so concurrent submissions cannot both succeed.
 */

import bcrypt from 'bcryptjs';
import type { PasswordResetAccountType } from '@prisma/client';
import { db } from '@/lib/db';
import { generateRawToken, hashToken } from '@/lib/b2b/tokens';
import { getB2bAppUrl } from '@/lib/b2b/app-url';
import { isValidPassword } from '@/lib/b2b/validation';
import { sendPasswordResetEmail } from '@/lib/email';
import { captureServerError } from '@/lib/observability/sentry';
import {
  PASSWORD_RESET_PAGE_PATH,
  PASSWORD_RESET_TOKEN_TTL_MINUTES,
  isWellFormedResetToken,
} from './constants';

/** Same cost as registration and B2B activation. */
const BCRYPT_COST = 12;

interface ResetTarget {
  accountType: PasswordResetAccountType;
  accountId: string;
  email: string;
  name: string | null;
}

export interface ValidResetToken {
  id: string;
  accountType: PasswordResetAccountType;
  accountId: string;
}

export type ResetPasswordResult =
  | { ok: true; accountType: PasswordResetAccountType }
  | { ok: false; reason: 'invalid_password' | 'password_mismatch' | 'invalid_token' };

class TokenNoLongerValidError extends Error {}

function ownerWhere(accountType: PasswordResetAccountType, accountId: string) {
  return accountType === 'CUSTOMER' ? { userId: accountId } : { b2bCustomerId: accountId };
}

/**
 * Link origin for reset emails. In production NEXT_PUBLIC_APP_URL is
 * mandatory: falling back to the request's Host header would let a forged
 * Host poison the emailed link.
 */
export function resolvePasswordResetAppUrl(requestOrigin: string): string {
  if (process.env.NODE_ENV === 'production' && !process.env.NEXT_PUBLIC_APP_URL?.trim()) {
    throw new Error('NEXT_PUBLIC_APP_URL must be configured to send password reset emails.');
  }
  return getB2bAppUrl(requestOrigin);
}

export function buildPasswordResetUrl(appUrl: string, rawToken: string): string {
  return `${appUrl}${PASSWORD_RESET_PAGE_PATH}#token=${rawToken}`;
}

/** Accounts that can sign in with a password for the given (normalized) email. */
async function findResetTargets(email: string): Promise<ResetTarget[]> {
  const [user, b2bCustomer] = await Promise.all([
    db.user.findUnique({
      where: { email },
      select: { id: true, email: true, fullName: true, passwordHash: true },
    }),
    db.b2bCustomer.findUnique({
      where: { email },
      select: { id: true, email: true, contactName: true, passwordHash: true, status: true },
    }),
  ]);

  const targets: ResetTarget[] = [];
  // OAuth-only users have no local password to reset.
  if (user?.passwordHash) {
    targets.push({ accountType: 'CUSTOMER', accountId: user.id, email: user.email, name: user.fullName });
  }
  // PENDING accounts must use their activation link; DISABLED ones cannot log in.
  if (b2bCustomer?.passwordHash && b2bCustomer.status === 'ACTIVE') {
    targets.push({
      accountType: 'B2B',
      accountId: b2bCustomer.id,
      email: b2bCustomer.email,
      name: b2bCustomer.contactName,
    });
  }
  return targets;
}

/** Revokes the account's active tokens and stores a new one. Returns the raw token. */
export async function issuePasswordResetToken(
  accountType: PasswordResetAccountType,
  accountId: string,
): Promise<string> {
  const now = new Date();
  const rawToken = generateRawToken();
  const owner = ownerWhere(accountType, accountId);

  await db.$transaction(async (tx) => {
    await tx.passwordResetToken.updateMany({
      where: { ...owner, usedAt: null, revokedAt: null },
      data: { revokedAt: now },
    });
    await tx.passwordResetToken.create({
      data: {
        accountType,
        ...owner,
        tokenHash: hashToken(rawToken),
        expiresAt: new Date(now.getTime() + PASSWORD_RESET_TOKEN_TTL_MINUTES * 60 * 1000),
      },
    });
  });

  return rawToken;
}

/**
 * Issues a token and sends the email for every matching account. Never throws
 * and never reports whether the email exists; failures go to Sentry without
 * the token or the email address.
 */
export async function requestPasswordReset({
  email,
  appUrl,
}: {
  email: string;
  appUrl: string;
}): Promise<void> {
  let targets: ResetTarget[];
  try {
    targets = await findResetTargets(email);
  } catch (error) {
    captureServerError({ error, module: 'password_reset', extra: { step: 'lookup' } });
    return;
  }

  for (const target of targets) {
    try {
      const rawToken = await issuePasswordResetToken(target.accountType, target.accountId);
      await sendPasswordResetEmail({
        to: target.email,
        resetUrl: buildPasswordResetUrl(appUrl, rawToken),
        expiresInMinutes: PASSWORD_RESET_TOKEN_TTL_MINUTES,
        accountType: target.accountType,
        name: target.name,
      });
    } catch (error) {
      captureServerError({
        error: error instanceof Error ? new Error(error.message) : new Error('password reset failed'),
        module: 'password_reset',
        extra: { step: 'issue_or_send', accountType: target.accountType, accountId: target.accountId },
      });
    }
  }
}

/** Returns the token only if it exists, is unexpired, unused, unrevoked and its account is eligible. */
export async function findValidResetToken(
  rawToken: unknown,
  now: Date = new Date(),
): Promise<ValidResetToken | null> {
  if (!isWellFormedResetToken(rawToken)) return null;

  const record = await db.passwordResetToken.findUnique({
    where: { tokenHash: hashToken(rawToken) },
    include: {
      user: { select: { id: true } },
      b2bCustomer: { select: { id: true, status: true } },
    },
  });

  if (!record || record.usedAt || record.revokedAt) return null;
  if (record.expiresAt.getTime() <= now.getTime()) return null;

  if (record.accountType === 'CUSTOMER') {
    if (!record.user) return null;
    return { id: record.id, accountType: 'CUSTOMER', accountId: record.user.id };
  }
  if (!record.b2bCustomer || record.b2bCustomer.status !== 'ACTIVE') return null;
  return { id: record.id, accountType: 'B2B', accountId: record.b2bCustomer.id };
}

/**
 * Validates the new password and token, then atomically: consumes the token,
 * stores the new bcrypt hash, revokes the account's other reset tokens and
 * invalidates its sessions.
 */
export async function resetPassword({
  token,
  password,
  confirmPassword,
}: {
  token: unknown;
  password: unknown;
  confirmPassword: unknown;
}): Promise<ResetPasswordResult> {
  if (typeof password !== 'string' || !isValidPassword(password)) {
    return { ok: false, reason: 'invalid_password' };
  }
  if (password !== confirmPassword) {
    return { ok: false, reason: 'password_mismatch' };
  }

  // Pre-check so invalid tokens never cost a bcrypt hash.
  const record = await findValidResetToken(token);
  if (!record) return { ok: false, reason: 'invalid_token' };

  const passwordHash = await bcrypt.hash(password, BCRYPT_COST);

  try {
    await db.$transaction(async (tx) => {
      const now = new Date();

      // Atomic single-use claim: a concurrent request re-evaluates this WHERE
      // after the first commit and matches nothing.
      const claimed = await tx.passwordResetToken.updateMany({
        where: { id: record.id, usedAt: null, revokedAt: null, expiresAt: { gt: now } },
        data: { usedAt: now },
      });
      if (claimed.count !== 1) throw new TokenNoLongerValidError();

      if (record.accountType === 'CUSTOMER') {
        await tx.user.update({
          where: { id: record.accountId },
          data: { passwordHash, passwordChangedAt: now },
        });
        // JWT sessions are revoked via passwordChangedAt; also drop any
        // adapter database sessions.
        await tx.session.deleteMany({ where: { userId: record.accountId } });
      } else {
        const updated = await tx.b2bCustomer.updateMany({
          where: { id: record.accountId, status: 'ACTIVE' },
          data: { passwordHash },
        });
        if (updated.count !== 1) throw new TokenNoLongerValidError();
        await tx.b2bSession.deleteMany({ where: { customerId: record.accountId } });
      }

      await tx.passwordResetToken.updateMany({
        where: { ...ownerWhere(record.accountType, record.accountId), usedAt: null, revokedAt: null },
        data: { revokedAt: now },
      });
    });
  } catch (error) {
    if (error instanceof TokenNoLongerValidError) return { ok: false, reason: 'invalid_token' };
    throw error;
  }

  return { ok: true, accountType: record.accountType };
}
