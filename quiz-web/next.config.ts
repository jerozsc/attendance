import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Served from https://www.ytotsys.xyz/quiz/ through the existing portal's Vercel rewrite.
  basePath: '/quiz',
  trailingSlash: true,
  // Next.js 16 dev tools badge adds an English tooltip; keep the Chinese-only experience.
  devIndicators: false,
  turbopack: { root: import.meta.dirname },
};

export default nextConfig;
