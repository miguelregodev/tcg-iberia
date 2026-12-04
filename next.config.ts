import type { NextConfig } from 'next';
import { withSentryConfig } from '@sentry/nextjs';
import { getR2ImageOrigin } from './src/lib/products/image-origin';

const r2ImageOrigin = getR2ImageOrigin();

const nextConfig: NextConfig = {
  distDir: process.env.NEXT_DEV_DIST_DIR || '.next',
  reactStrictMode: true,
  images: {
    remotePatterns: [
      ...(r2ImageOrigin ? [{ protocol: 'https' as const, hostname: new URL(r2ImageOrigin).hostname }] : []),
      {
        protocol: 'https',
        hostname: '*.supabase.co',
      },
    ],
  },
  async rewrites() {
    return [
      // Some proxies/browsers can request Next assets relative to nested routes.
      { source: '/admin/_next/:path*', destination: '/_next/:path*' },
      { source: '/mi-cuenta/_next/:path*', destination: '/_next/:path*' },
    ];
  },
};

export default withSentryConfig(nextConfig, {
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  silent: !process.env.CI,
  widenClientFileUpload: true,
  sourcemaps: {
    deleteSourcemapsAfterUpload: true,
  },
  disableLogger: true,
  authToken: process.env.SENTRY_AUTH_TOKEN,
});