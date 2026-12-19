import type { Metadata } from "next";
import { Analytics } from "@vercel/analytics/next";
import "@/styles/globals.css";
import { CartProvider } from "@/context/CartContext";
import { PostHogProvider } from "@/components/providers/PostHogProvider";
import { SessionProvider } from "@/components/providers/SessionProvider";
import { B2BSessionProvider } from "@/context/B2BSessionContext";
import { CookieConsentBanner } from "@/components/CookieConsentBanner";

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_APP_URL?.trim() || 'https://tcgiberia.com'),
  title: "TCG Iberia - Trading Card Game Store",
  description: "Cartas coleccionables, sobres y cajas selladas de distintos juegos TCG. Envíos en la UE.",
  keywords: "TCG, trading cards, collectors, cartas coleccionables",
  icons: {
    icon: "/images/logo.png",
  },
  openGraph: {
    title: "TCG Iberia - Trading Card Game Store",
    description: "Cartas coleccionables, sobres y cajas selladas de distintos juegos TCG.",
    type: "website",
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body className="bg-dark-bg text-text-primary antialiased">
        <PostHogProvider>
          <SessionProvider>
            <B2BSessionProvider>
              <CartProvider>
                <main>{children}</main>
                <CookieConsentBanner />
              </CartProvider>
            </B2BSessionProvider>
          </SessionProvider>
        </PostHogProvider>
        <Analytics />
      </body>
    </html>
  );
}