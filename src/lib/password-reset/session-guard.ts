/**
 * Customer (NextAuth JWT) session revocation after a password reset.
 *
 * JWT sessions are stateless, so a reset stamps `User.passwordChangedAt` and
 * the `jwt` callback in src/lib/auth.ts rejects any token whose sign-in time
 * is older than that instant. Kept free of heavy imports because it runs on
 * every session check.
 */

import { db } from '@/lib/db';

export async function isSessionRevokedByPasswordChange(
  userId: string,
  authTimeMs: number,
): Promise<boolean> {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { passwordChangedAt: true },
  });
  if (!user) return true;
  return !!user.passwordChangedAt && user.passwordChangedAt.getTime() > authTimeMs;
}
