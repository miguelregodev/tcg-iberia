'use client';

/**
 * B2BModal
 *
 * Dual-mode modal used across the site for wholesale account access:
 *   - `login`   → email + password form → POST /api/b2b/login
 *   - `request` → email-only form       → POST /api/b2b/request
 *
 * The two modes toggle via a small link at the bottom of the panel. Follows
 * the same aesthetic as `LoginModal` (backdrop, centered panel, animate-fadeIn
 * / animate-slideUp, red-600 primary buttons).
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { signOut, useSession } from 'next-auth/react';
import { useB2BSession } from '@/context/B2BSessionContext';
import { PASSWORD_RESET_REQUEST_PATH } from '@/lib/password-reset/constants';

type Mode = 'login' | 'request';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  /** Optional starting mode. Defaults to 'login'. */
  initialMode?: Mode;
  /** Optional success message shown in login mode (e.g. after a password reset). */
  notice?: string | null;
  /** Internal path to open after a successful login. Defaults to the B2B catalog. */
  redirectTo?: string;
  /** Keep the modal open on the B2B login form after the retail customer signs out. */
  loginAfterCustomerSignOut?: boolean;
}

const inputClass =
  'w-full bg-dark-bgSecondary border border-dark-border rounded-lg px-3.5 py-2.5 text-sm text-text-primary placeholder-text-muted focus:outline-none focus:ring-2 focus:ring-premium-gold focus:border-premium-gold transition-colors disabled:opacity-50';

export function B2BModal({
  isOpen, onClose, initialMode = 'login', notice, redirectTo = '/b2b-catalog', loginAfterCustomerSignOut = false,
}: Props) {
  const router = useRouter();
  const { refresh } = useB2BSession();
  const { data: customerSession } = useSession();
  // Hides the retail-session notice immediately, before useSession refetches.
  const [customerSignedOut, setCustomerSignedOut] = useState(false);
  const hasCustomerSession = !!customerSession?.user && !customerSignedOut;
  const [mode, setMode] = useState<Mode>(initialMode);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const overlayRef = useRef<HTMLDivElement>(null);

  // Reset form + mode whenever the modal opens.
  useEffect(() => {
    if (!isOpen) return;
    setMode(initialMode);
    setCustomerSignedOut(false);
    setEmail('');
    setPassword('');
    setError(null);
    setSuccess(null);
  }, [isOpen, initialMode]);

  // Body-scroll lock + Escape to close.
  useEffect(() => {
    if (!isOpen) return;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = '';
      document.removeEventListener('keydown', onKey);
    };
  }, [isOpen, onClose]);

  const handleLogin = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      setError(null);
      setSuccess(null);
      if (!email.trim() || !password) {
        setError('Introduce email y contraseña.');
        return;
      }
      setLoading(true);
      try {
        const res = await fetch('/api/b2b/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ email: email.trim(), password }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setError(data.error ?? 'No se pudo iniciar sesión.');
          return;
        }
        // Success → redirect to the requested B2B page
        await refresh();
        onClose();
        router.push(redirectTo);
        router.refresh();
      } catch {
        setError('Ha ocurrido un error. Inténtalo de nuevo.');
      } finally {
        setLoading(false);
      }
    },
    [email, password, refresh, router, onClose, redirectTo]
  );

  const handleRequest = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      setError(null);
      setSuccess(null);
      if (!email.trim()) {
        setError('Introduce tu correo electrónico.');
        return;
      }
      setLoading(true);
      try {
        const res = await fetch('/api/b2b/request', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ email: email.trim() }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setError(data.error ?? 'No se pudo enviar la solicitud.');
          return;
        }
        setSuccess(
          'Solicitud recibida. Te hemos enviado un correo con la documentación que necesitamos para activar tu cuenta.'
        );
        setEmail('');
      } catch {
        setError('Ha ocurrido un error. Inténtalo de nuevo.');
      } finally {
        setLoading(false);
      }
    },
    [email]
  );

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center p-4 animate-fadeIn"
      aria-modal="true"
      role="dialog"
      aria-labelledby="b2b-modal-title"
    >
      <div
        ref={overlayRef}
        className="absolute inset-0 bg-black/50"
        onClick={onClose}
      />

      <div className="relative bg-dark-surface border border-dark-border rounded-2xl shadow-elevated w-full max-w-md p-8 animate-slideUp">
        <button
          onClick={onClose}
          className="absolute top-4 right-4 text-text-muted hover:text-text-primary transition-colors"
          aria-label="Cerrar"
        >
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>

        <div className="mb-6 text-center">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-premium-gold/15 text-premium-gold text-xs font-semibold tracking-wide uppercase">
            TCG Iberia · B2B
          </div>
          <h2 id="b2b-modal-title" className="mt-3 text-2xl font-bold text-text-primary">
            {mode === 'login' ? 'Acceso mayorista' : 'Solicita tu cuenta B2B'}
          </h2>
          <p className="mt-1 text-sm text-text-secondary">
            {mode === 'login'
              ? 'Introduce tus credenciales para ver tarifas mayoristas.'
              : 'Escribe tu email y te enviaremos la documentación que necesitamos.'}
          </p>
        </div>

        {notice && mode === 'login' && !error && !hasCustomerSession && (
          <div
            role="status"
            aria-live="polite"
            className="mb-4 px-4 py-3 bg-success-bg border border-success/30 text-success rounded-lg text-sm"
          >
            {notice}
          </div>
        )}
        {error && (
          <div className="mb-4 px-4 py-3 bg-danger-bg border border-danger/30 text-danger rounded-lg text-sm">
            {error}
          </div>
        )}
        {success && (
          <div className="mb-4 px-4 py-3 bg-success-bg border border-success/30 text-success rounded-lg text-sm">
            {success}
          </div>
        )}

        {hasCustomerSession ? (
          <div className="mb-4 px-4 py-4 bg-premium-gold/10 border border-premium-gold/30 rounded-lg text-sm text-text-primary space-y-2">
            <p>
              Estás dentro como cliente particular
              {customerSession?.user?.email ? ` (${customerSession.user.email})` : ''}. Cierra la
              sesión de cliente antes de acceder al portal B2B.
            </p>
            <button
              type="button"
              onClick={async () => {
                await signOut({ redirect: false });
                router.refresh();
                if (loginAfterCustomerSignOut) {
                  setCustomerSignedOut(true);
                  setMode('login');
                  setError(null);
                } else {
                  onClose();
                }
              }}
              className="w-full text-center px-4 py-2 rounded-lg bg-premium-gold text-dark-bg text-sm font-semibold hover:bg-premium-gold_dark transition-colors"
            >
              Cerrar sesión de cliente
            </button>
          </div>
        ) : mode === 'login' ? (
          <form onSubmit={handleLogin} className="space-y-4" noValidate>
            <div>
              <label htmlFor="b2b-email" className="block text-sm font-medium text-text-secondary mb-1">
                Correo electrónico
              </label>
              <input
                id="b2b-email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                disabled={loading}
                className={inputClass}
                placeholder="empresa@ejemplo.com"
              />
            </div>
            <div>
              <label htmlFor="b2b-password" className="block text-sm font-medium text-text-secondary mb-1">
                Contraseña
              </label>
              <input
                id="b2b-password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                disabled={loading}
                className={inputClass}
                placeholder="••••••••"
              />
              <div className="mt-2 text-right">
                <Link
                  href={`${PASSWORD_RESET_REQUEST_PATH}?origen=b2b`}
                  onClick={onClose}
                  className="text-sm text-premium-gold hover:text-premium-gold_dark font-medium focus:outline-none focus-visible:underline"
                >
                  He olvidado la contraseña
                </Link>
              </div>
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full btn btn-primary disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {loading ? 'Accediendo…' : 'Acceder'}
            </button>
          </form>
        ) : (
          <form onSubmit={handleRequest} className="space-y-4" noValidate>
            <div>
              <label htmlFor="b2b-req-email" className="block text-sm font-medium text-text-secondary mb-1">
                Correo electrónico
              </label>
              <input
                id="b2b-req-email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                disabled={loading || !!success}
                className={inputClass}
                placeholder="empresa@ejemplo.com"
              />
            </div>
            <button
              type="submit"
              disabled={loading || !!success}
              className="w-full btn btn-primary disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {loading ? 'Enviando…' : success ? 'Solicitud enviada' : 'Solicitar cuenta B2B'}
            </button>
          </form>
        )}

        {!hasCustomerSession && (
          <div className="mt-6 pt-4 border-t border-dark-border text-center text-sm">
            {mode === 'login' ? (
              <button
                type="button"
                onClick={() => {
                  setMode('request');
                  setError(null);
                  setSuccess(null);
                }}
                className="text-premium-gold hover:text-premium-gold_dark font-medium"
              >
                Solicita tu cuenta B2B para acceder a tarifas mayoristas
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError(null);
                  setSuccess(null);
                }}
                className="text-text-secondary hover:text-text-primary font-medium"
              >
                ← Volver a iniciar sesión
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
