import { describe, expect, it } from 'vitest';
import { buildPasswordResetEmail } from '@/lib/email';
import {
  loginPathAfterReset,
  normalizeResetEmail,
  readResetTokenFromHash,
} from './constants';

const TOKEN = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJ0123456';

describe('password reset helpers', () => {
  it('normalizes emails consistently and rejects invalid ones', () => {
    expect(normalizeResetEmail('  Ana@Example.COM ')).toBe('ana@example.com');
    expect(normalizeResetEmail('ana@example')).toBeNull();
    expect(normalizeResetEmail(`${'a'.repeat(250)}@example.com`)).toBeNull();
    expect(normalizeResetEmail(undefined)).toBeNull();
  });

  it('reads only well-formed tokens from the URL fragment', () => {
    expect(readResetTokenFromHash(`#token=${TOKEN}`)).toBe(TOKEN);
    expect(readResetTokenFromHash('#token=short')).toBeNull();
    expect(readResetTokenFromHash('')).toBeNull();
  });

  it('redirects to fixed login paths only', () => {
    expect(loginPathAfterReset('CUSTOMER')).toBe('/?login=1&reset=ok');
    expect(loginPathAfterReset('B2B')).toBe('/?b2b=1&reset=ok');
  });
});

describe('password reset email', () => {
  it('is in Spanish with the button, fallback link, expiry and ignore notice', () => {
    const resetUrl = `https://tcgiberia.com/restablecer-contrasena#token=${TOKEN}`;
    const { subject, html, text } = buildPasswordResetEmail({
      to: 'ana@example.com', resetUrl, expiresInMinutes: 60, accountType: 'CUSTOMER', name: 'Ana <b>',
    });

    expect(subject).toContain('Restablece tu contraseña');
    expect(html).toContain('Restablecer contrase&ntilde;a</a>');
    expect(html.match(new RegExp(`href="${resetUrl}"`, 'g'))).toHaveLength(2);
    expect(html).toContain('60 minutos');
    expect(html).toContain('puedes ignorar este correo');
    expect(html).toContain('Ana &lt;b&gt;');
    expect(text).toContain(resetUrl);
    expect(text).toContain('caduca en 60 minutos');
  });

  it('mentions the B2B account for wholesale customers', () => {
    const { text } = buildPasswordResetEmail({
      to: 'b@example.com', resetUrl: 'https://x.test/r#token=t', expiresInMinutes: 60, accountType: 'B2B',
    });
    expect(text).toContain('cuenta profesional (B2B)');
  });
});
