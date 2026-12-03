/**
 * Password-recovery constants and pure helpers.
 *
 * Client-safe: no server-only imports, so the recovery pages share the exact
 * same messages, paths and validation rules as the API.
 */

import { isValidEmail } from '@/lib/b2b/validation';

export type PasswordResetAccountKind = 'CUSTOMER' | 'B2B';

export const PASSWORD_RESET_TOKEN_TTL_MINUTES = 60;

export const PASSWORD_RESET_REQUEST_PATH = '/recuperar-contrasena';
export const PASSWORD_RESET_PAGE_PATH = '/restablecer-contrasena';

/** Login entry points (the home page opens the matching login modal). */
const LOGIN_PATHS: Record<PasswordResetAccountKind, string> = {
  CUSTOMER: '/?login=1',
  B2B: '/?b2b=1',
};

export const PASSWORD_RESET_SUCCESS_QUERY_VALUE = 'ok';

export const PASSWORD_RESET_GENERIC_MESSAGE =
  'Si existe una cuenta asociada a este correo electrónico, recibirás un enlace para restablecer tu contraseña.';

export const PASSWORD_RESET_SUCCESS_MESSAGE =
  'Tu contraseña se ha actualizado correctamente. Ya puedes iniciar sesión.';

export const PASSWORD_RESET_INVALID_LINK_MESSAGE =
  'Este enlace para restablecer la contraseña no es válido, ha caducado o ya se ha utilizado. Solicita uno nuevo para continuar.';

export const PASSWORD_RESET_INVALID_EMAIL_MESSAGE = 'Introduce un correo electrónico válido.';

export const PASSWORD_RESET_MISMATCH_MESSAGE = 'Las contraseñas no coinciden.';

export const PASSWORD_RESET_RATE_LIMIT_MESSAGE =
  'Has realizado demasiados intentos. Vuelve a intentarlo en unos minutos.';

export function loginPath(kind: PasswordResetAccountKind): string {
  return LOGIN_PATHS[kind];
}

export function loginPathAfterReset(kind: PasswordResetAccountKind): string {
  return `${LOGIN_PATHS[kind]}&reset=${PASSWORD_RESET_SUCCESS_QUERY_VALUE}`;
}

/**
 * Normalize an email exactly like registration and both login flows do
 * (trim + lowercase). Returns null when the value is not a valid email.
 */
export function normalizeResetEmail(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const email = input.trim().toLowerCase();
  if (!email || email.length > 255 || !isValidEmail(email)) return null;
  return email;
}

/** Raw tokens are 32 random bytes encoded as base64url (43 chars). */
const RESET_TOKEN_REGEX = /^[A-Za-z0-9_-]{43}$/;

export function isWellFormedResetToken(token: unknown): token is string {
  return typeof token === 'string' && RESET_TOKEN_REGEX.test(token);
}

/** Reads the token from a `#token=...` URL fragment. */
export function readResetTokenFromHash(hash: string): string | null {
  const params = new URLSearchParams(hash.startsWith('#') ? hash.slice(1) : hash);
  const token = params.get('token');
  return isWellFormedResetToken(token) ? token : null;
}
