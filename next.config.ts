import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV === 'development';

type Sources = Partial<Record<'script' | 'connect' | 'img' | 'frame' | 'form', string>>;

// Content-Security-Policy: lists the only hosts a page may load code from or
// send data to. Inline scripts stay allowed because Next.js injects them into
// statically rendered pages.
const csp = (ancestors: "'none'" | "'self'", extra: Sources = {}) => [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ''} ${extra.script ?? ''}`,
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  // Experience photos, audio and video are hosted in several places.
  `img-src 'self' data: blob: https: ${extra.img ?? ''}`,
  "media-src 'self' data: blob: https:",
  // Firebase: admin login and the dashboard's database reads.
  `connect-src 'self' https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://firestore.googleapis.com ${extra.connect ?? ''}`,
  "worker-src 'self' blob:",
  `frame-src 'self' ${extra.frame ?? ''}`,
  `form-action 'self' ${extra.form ?? ''}`,
  "object-src 'none'",
  "base-uri 'self'",
  `frame-ancestors ${ancestors}`,
].map(rule => rule.replace(/\s+/g, ' ').trim()).join('; ');

// Meta Pixel, GA4 and PostHog: only where components/Analytics.tsx loads them.
const MARKETING: Sources = {
  script: 'https://connect.facebook.net https://www.googletagmanager.com https://*.posthog.com',
  connect: 'https://www.facebook.com https://connect.facebook.net https://www.googletagmanager.com https://*.google-analytics.com https://*.analytics.google.com https://*.g.doubleclick.net https://www.google.com https://*.posthog.com',
  frame: 'https://www.facebook.com https://www.googletagmanager.com',
  form: 'https://www.facebook.com',
};

const headersFor = (policy: string, frame: 'DENY' | 'SAMEORIGIN', options: { noindex?: boolean; referrer?: string } = {}) => [
  // Browsers stick to HTTPS for 2 years.
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: options.referrer ?? 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(self), payment=(self)' },
  { key: 'X-Frame-Options', value: frame },
  { key: 'Content-Security-Policy', value: policy },
  ...(options.noindex ? [{ key: 'X-Robots-Tag', value: 'noindex, nofollow, noarchive, nosnippet' }] : []),
];

const nextConfig: NextConfig = {
  serverExternalPackages: ['firebase-admin'],
  poweredByHeader: false,

  // Next.js adds up the headers of every rule that matches, so each path must
  // match exactly one of these.
  async headers() {
    return [
      // Access link page: reports the sale after a purchase.
      { source: '/play/t/:path*', headers: headersFor(csp("'none'", MARKETING), 'DENY', { noindex: true, referrer: 'same-origin' }) },
      // Player: the dashboard editor embeds it, nobody else can. No third-party code.
      { source: '/play/:id', headers: headersFor(csp("'self'"), 'SAMEORIGIN', { noindex: true, referrer: 'same-origin' }) },
      // Admin area: no third-party code.
      { source: '/dashboard/:path*', headers: headersFor(csp("'none'"), 'DENY', { noindex: true }) },
      { source: '/login', headers: headersFor(csp("'none'"), 'DENY', { noindex: true }) },
      // Everything else.
      { source: '/((?!play/|dashboard(?:/|$)|login$).*)', headers: headersFor(csp("'none'", MARKETING), 'DENY') },
    ];
  },
};

export default nextConfig;
