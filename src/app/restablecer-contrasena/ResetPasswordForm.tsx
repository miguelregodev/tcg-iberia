'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { isValidPassword, PASSWORD_RULES_TEXT } from '@/lib/b2b/validation';
import {
  PASSWORD_RESET_INVALID_LINK_MESSAGE,
  PASSWORD_RESET_MISMATCH_MESSAGE,
  PASSWORD_RESET_PAGE_PATH,
  PASSWORD_RESET_REQUEST_PATH,
  PASSWORD_RESET_SUCCESS_MESSAGE,
  loginPathAfterReset,
  readResetTokenFromHash,
} from '@/lib/password-reset/constants';

type Status = 'checking' | 'invalid' | 'ready' | 'done';

interface FieldErrors {
  password?: string;
  confirmPassword?: string;
}

const inputBase =
  'w-full bg-dark-bgSecondary border rounded-lg pl-4 pr-20 py-2.5 text-sm text-text-primary placeholder-text-muted focus:outline-none focus:ring-1 transition-colors';

function inputClass(hasError: boolean) {
  return `${inputBase} ${
    hasError
      ? 'border-danger focus:border-danger focus:ring-danger'
      : 'border-dark-border focus:border-premium-gold focus:ring-premium-gold'
  }`;
}

export function ResetPasswordForm() {
  const router = useRouter();
  const tokenRef = useRef<string | null>(null);

  const [status, setStatus] = useState<Status>('checking');
  const [invalidMessage, setInvalidMessage] = useState(PASSWORD_RESET_INVALID_LINK_MESSAGE);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    // Read the token once and strip it from the address bar so it does not
    // linger in history, analytics or error reports.
    if (tokenRef.current === null) {
      tokenRef.current = readResetTokenFromHash(window.location.hash) ?? '';
      if (window.location.hash) {
        window.history.replaceState(window.history.state, '', PASSWORD_RESET_PAGE_PATH);
      }
    }
    const token = tokenRef.current;
    if (!token) {
      setStatus('invalid');
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/password-reset/validate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          cache: 'no-store',
          body: JSON.stringify({ token }),
        });
        if (cancelled) return;
        if (res.ok) {
          setStatus('ready');
          return;
        }
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (res.status !== 410 && data.error) setInvalidMessage(data.error);
        setStatus('invalid');
      } catch {
        if (!cancelled) {
          setInvalidMessage('No se ha podido comprobar el enlace. Inténtalo de nuevo más tarde.');
          setStatus('invalid');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const validate = (): boolean => {
    const next: FieldErrors = {};
    if (!password) next.password = 'La nueva contraseña es obligatoria.';
    else if (!isValidPassword(password)) next.password = PASSWORD_RULES_TEXT;
    if (!confirmPassword) next.confirmPassword = 'Confirma la nueva contraseña.';
    else if (password && password !== confirmPassword) next.confirmPassword = PASSWORD_RESET_MISMATCH_MESSAGE;
    setFieldErrors(next);
    return Object.keys(next).length === 0;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    if (!validate()) return;

    setSubmitting(true);
    try {
      const res = await fetch('/api/password-reset/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: tokenRef.current, password, confirmPassword }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 410) {
        setInvalidMessage(data.error ?? PASSWORD_RESET_INVALID_LINK_MESSAGE);
        setStatus('invalid');
        return;
      }
      if (!res.ok) {
        setError(data.error ?? 'Ha ocurrido un error. Inténtalo de nuevo.');
        return;
      }
      setPassword('');
      setConfirmPassword('');
      setStatus('done');
      // Destination is chosen from fixed paths, never from the response.
      router.replace(loginPathAfterReset(data.accountType === 'B2B' ? 'B2B' : 'CUSTOMER'));
    } catch {
      setError('Ha ocurrido un error. Inténtalo de nuevo.');
    } finally {
      setSubmitting(false);
    }
  };

  const toggle = (
    <button
      type="button"
      onClick={() => setShowPassword((v) => !v)}
      aria-pressed={showPassword}
      aria-label={showPassword ? 'Ocultar contraseñas' : 'Mostrar contraseñas'}
      className="absolute inset-y-0 right-0 px-3 text-xs font-semibold text-premium-gold hover:text-premium-gold_dark focus:outline-none focus-visible:underline"
      disabled={submitting}
    >
      {showPassword ? 'Ocultar' : 'Mostrar'}
    </button>
  );

  return (
    <div className="card">
      <h1 className="text-h2 text-center mb-6">Restablecer contraseña</h1>

      {status === 'checking' && (
        <div className="flex items-center justify-center py-8" role="status" aria-live="polite">
          <span className="h-8 w-8 rounded-full border-2 border-premium-gold border-t-transparent animate-spin" />
          <span className="sr-only">Comprobando el enlace…</span>
        </div>
      )}

      {status === 'invalid' && (
        <div className="text-center space-y-5">
          <div role="alert" className="px-4 py-3 bg-danger-bg border border-danger/30 text-danger rounded-lg text-sm">
            {invalidMessage}
          </div>
          <Link href={PASSWORD_RESET_REQUEST_PATH} className="w-full btn btn-primary inline-block">
            Solicitar un nuevo enlace
          </Link>
        </div>
      )}

      {status === 'done' && (
        <div role="status" aria-live="polite" className="px-4 py-3 bg-success-bg border border-success/30 text-success rounded-lg text-sm">
          {PASSWORD_RESET_SUCCESS_MESSAGE}
        </div>
      )}

      {status === 'ready' && (
        <>
          {error && (
            <div role="alert" className="mb-5 px-4 py-3 bg-danger-bg border border-danger/30 text-danger rounded-lg text-sm">
              {error}
            </div>
          )}
          <form onSubmit={handleSubmit} className="space-y-5" noValidate>
            <div>
              <label htmlFor="new-password" className="block text-sm font-medium text-text-secondary mb-1">
                Nueva contraseña <span className="text-premium-gold">*</span>
              </label>
              <div className="relative">
                <input
                  id="new-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (fieldErrors.password) setFieldErrors((p) => ({ ...p, password: undefined }));
                  }}
                  disabled={submitting}
                  required
                  aria-invalid={!!fieldErrors.password}
                  aria-describedby="new-password-help"
                  className={inputClass(!!fieldErrors.password)}
                />
                {toggle}
              </div>
              <p id="new-password-help" className={`mt-1 text-xs ${fieldErrors.password ? 'text-danger' : 'text-text-secondary'}`}>
                {fieldErrors.password ?? 'Mínimo 8 caracteres, con al menos una letra y un número.'}
              </p>
            </div>

            <div>
              <label htmlFor="confirm-password" className="block text-sm font-medium text-text-secondary mb-1">
                Confirmar nueva contraseña <span className="text-premium-gold">*</span>
              </label>
              <input
                id="confirm-password"
                name="confirmPassword"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => {
                  setConfirmPassword(e.target.value);
                  if (fieldErrors.confirmPassword) setFieldErrors((p) => ({ ...p, confirmPassword: undefined }));
                }}
                disabled={submitting}
                required
                aria-invalid={!!fieldErrors.confirmPassword}
                aria-describedby={fieldErrors.confirmPassword ? 'confirm-password-error' : undefined}
                className={inputClass(!!fieldErrors.confirmPassword).replace('pr-20', 'pr-4')}
              />
              {fieldErrors.confirmPassword && (
                <p id="confirm-password-error" className="mt-1 text-xs text-danger">
                  {fieldErrors.confirmPassword}
                </p>
              )}
            </div>

            <button
              type="submit"
              disabled={submitting}
              aria-busy={submitting}
              className="w-full btn btn-primary disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {submitting ? 'Guardando…' : 'Guardar nueva contraseña'}
            </button>
          </form>
        </>
      )}
    </div>
  );
}
