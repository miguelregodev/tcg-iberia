'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  PASSWORD_RESET_GENERIC_MESSAGE,
  PASSWORD_RESET_INVALID_EMAIL_MESSAGE,
  loginPath,
  normalizeResetEmail,
} from '@/lib/password-reset/constants';

export function ForgotPasswordForm() {
  const searchParams = useSearchParams();
  // Only selects which login modal the back link opens; never a URL.
  const backHref = loginPath(searchParams.get('origen') === 'b2b' ? 'B2B' : 'CUSTOMER');

  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    setError(null);

    const normalized = normalizeResetEmail(email);
    if (!normalized) {
      setFieldError(email.trim() ? PASSWORD_RESET_INVALID_EMAIL_MESSAGE : 'El correo electrónico es obligatorio.');
      return;
    }
    setFieldError(null);

    setLoading(true);
    try {
      const res = await fetch('/api/password-reset/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: normalized }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? 'Ha ocurrido un error. Inténtalo de nuevo.');
        return;
      }
      setSent(true);
    } catch {
      setError('Ha ocurrido un error. Inténtalo de nuevo.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="card">
      <h1 className="text-h2 text-center mb-2">Recuperar contraseña</h1>
      <p className="text-center text-sm text-text-secondary mb-6">
        Introduce el correo electrónico asociado a tu cuenta y te enviaremos un enlace para restablecer tu
        contraseña.
      </p>

      <div aria-live="polite">
        {sent && (
          <div
            role="status"
            className="mb-6 px-4 py-3 bg-success-bg border border-success/30 text-success rounded-lg text-sm"
          >
            {PASSWORD_RESET_GENERIC_MESSAGE}
          </div>
        )}
        {error && (
          <div role="alert" className="mb-6 px-4 py-3 bg-danger-bg border border-danger/30 text-danger rounded-lg text-sm">
            {error}
          </div>
        )}
      </div>

      {!sent && (
        <form onSubmit={handleSubmit} className="space-y-5" noValidate>
          <div>
            <label htmlFor="reset-email" className="block text-sm font-medium text-text-secondary mb-1">
              Email
            </label>
            <input
              id="reset-email"
              name="email"
              type="email"
              autoComplete="email"
              inputMode="email"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                if (fieldError) setFieldError(null);
              }}
              placeholder="tu@email.com"
              disabled={loading}
              required
              aria-invalid={!!fieldError}
              aria-describedby={fieldError ? 'reset-email-error' : undefined}
              className={`w-full bg-dark-bgSecondary border rounded-lg px-4 py-2.5 text-sm text-text-primary placeholder-text-muted focus:outline-none focus:ring-1 transition-colors ${
                fieldError
                  ? 'border-danger focus:border-danger focus:ring-danger'
                  : 'border-dark-border focus:border-premium-gold focus:ring-premium-gold'
              }`}
            />
            {fieldError && (
              <p id="reset-email-error" className="mt-1 text-xs text-danger">
                {fieldError}
              </p>
            )}
          </div>

          <button
            type="submit"
            disabled={loading}
            aria-busy={loading}
            className="w-full btn btn-primary disabled:opacity-60 disabled:cursor-not-allowed"
          >
            {loading ? 'Enviando…' : 'Enviar enlace de recuperación'}
          </button>
        </form>
      )}

      <p className="text-center text-sm mt-6">
        <Link href={backHref} className="text-premium-gold hover:text-premium-gold_dark font-semibold">
          Volver al inicio de sesión
        </Link>
      </p>
    </div>
  );
}
