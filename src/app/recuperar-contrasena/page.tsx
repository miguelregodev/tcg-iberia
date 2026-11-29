import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { ForgotPasswordForm } from './ForgotPasswordForm';

export const metadata: Metadata = {
  title: 'Recuperar contraseña - TCG Iberia',
  robots: { index: false, follow: false },
};

export default function RecuperarContrasenaPage() {
  return (
    <div className="min-h-screen bg-dark-bg">
      <header className="bg-dark-bg border-b border-dark-border py-4 px-4 flex justify-center items-center">
        <Link href="/" className="flex items-center gap-2">
          <img src="/images/logo.png" alt="TCG Iberia" className="h-10 w-auto" />
          <span className="text-lg md:text-2xl font-bold text-premium-gold">TCG Iberia</span>
        </Link>
      </header>

      <div className="section">
        <div className="container-custom">
          <div className="max-w-md mx-auto">
            <Suspense fallback={null}>
              <ForgotPasswordForm />
            </Suspense>
          </div>
        </div>
      </div>
    </div>
  );
}
