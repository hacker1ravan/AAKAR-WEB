import type { NextConfig } from "next";

const isHttpsDeploy =
  process.env.VERCEL === "1" || Boolean(process.env.NEXTAUTH_URL?.startsWith("https://"));

const cspDirectives = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
  // Next.js hydration + the inline Google Analytics bootstrap need inline scripts; Razorpay may use eval; Turnstile loads from challenges.cloudflare.com.
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://checkout.razorpay.com https://www.googletagmanager.com https://challenges.cloudflare.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  "connect-src 'self' https://*.razorpay.com https://lumberjack.razorpay.com https://www.google-analytics.com https://*.google-analytics.com https://*.analytics.google.com https://www.googletagmanager.com https://challenges.cloudflare.com https://vitals.vercel-insights.com",
  "frame-src https://*.razorpay.com https://api.razorpay.com https://challenges.cloudflare.com",
  "worker-src 'self' blob:",
  ...(isHttpsDeploy ? ["upgrade-insecure-requests"] : []),
];
const csp = cspDirectives.join("; ");

const noStoreHeaders = [
  { key: "Cache-Control", value: "private, no-store, max-age=0" },
  { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
  { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  compress: true,
  productionBrowserSourceMaps: false,
  images: {
    formats: ["image/avif", "image/webp"],
  },
  // pdfkit reads its font files from disk, so it must not be bundled
  serverExternalPackages: ["pdfkit"],
  // Next's dependency tracer can't see pdfkit's dynamically-loaded standard-font
  // metrics (js/standard-fonts/*.cjs) or AFM data (js/data/*.afm), so on Vercel the
  // serverless bundle ships without them and PDF generation fails with MODULE_NOT_FOUND.
  // Force-include them for every route that reaches invoicePdf(), including queued order emails:
  //  - /invoice/[id]/pdf          → invoicePdf() directly
  //  - /api/admin/orders/[id]     → setOrderStatus() attaches the invoice to the "shipped" email
  //  - /api/orders, .../cancel, /api/cron/expire-orders → also reach setOrderStatus()
  //  - /api/cron/jobs, /api/admin/observability → processDueJobs() executes queued order_status_notify
  //  - /api/payment/*, /api/webhooks/* → fallback order paid notification
  outputFileTracingIncludes: {
    "/invoice/[id]/pdf": [
      "./node_modules/pdfkit/js/standard-fonts/**/*",
      "./node_modules/pdfkit/js/data/**/*",
    ],
    "/api/admin/orders/[id]": [
      "./node_modules/pdfkit/js/standard-fonts/**/*",
      "./node_modules/pdfkit/js/data/**/*",
    ],
    "/api/orders": [
      "./node_modules/pdfkit/js/standard-fonts/**/*",
      "./node_modules/pdfkit/js/data/**/*",
    ],
    "/api/orders/[id]/cancel": [
      "./node_modules/pdfkit/js/standard-fonts/**/*",
      "./node_modules/pdfkit/js/data/**/*",
    ],
    "/api/cron/expire-orders": [
      "./node_modules/pdfkit/js/standard-fonts/**/*",
      "./node_modules/pdfkit/js/data/**/*",
    ],
    "/api/cron/jobs": [
      "./node_modules/pdfkit/js/standard-fonts/**/*",
      "./node_modules/pdfkit/js/data/**/*",
    ],
    "/api/admin/observability": [
      "./node_modules/pdfkit/js/standard-fonts/**/*",
      "./node_modules/pdfkit/js/data/**/*",
    ],
    "/api/payment/verify": [
      "./node_modules/pdfkit/js/standard-fonts/**/*",
      "./node_modules/pdfkit/js/data/**/*",
    ],
    "/api/payment/phonepe/status": [
      "./node_modules/pdfkit/js/standard-fonts/**/*",
      "./node_modules/pdfkit/js/data/**/*",
    ],
    "/api/webhooks/razorpay": [
      "./node_modules/pdfkit/js/standard-fonts/**/*",
      "./node_modules/pdfkit/js/data/**/*",
    ],
    "/api/webhooks/phonepe": [
      "./node_modules/pdfkit/js/standard-fonts/**/*",
      "./node_modules/pdfkit/js/data/**/*",
    ],
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), usb=(), browsing-topics=()" },
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
          { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" },
          { key: "X-DNS-Prefetch-Control", value: "on" },
          { key: "Content-Security-Policy", value: csp },
        ],
      },
      {
        source: "/admin/:path*",
        headers: noStoreHeaders,
      },
      {
        source: "/invoice/:path*",
        headers: noStoreHeaders,
      },
      {
        source: "/api/:path*",
        headers: [
          { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
          { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
        ],
      },
      {
        source: "/api/(admin|account|orders|auth|payment|returns|wishlist)/:path*",
        headers: [{ key: "Cache-Control", value: "private, no-store, max-age=0" }],
      },
    ];
  },
};

export default nextConfig;
