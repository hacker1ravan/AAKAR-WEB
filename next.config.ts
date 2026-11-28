import type { NextConfig } from "next";

// Content-Security-Policy, shipped in REPORT-ONLY mode first: the browser never blocks anything,
// it only logs violations to the console. This lets us confirm Razorpay checkout, Google Analytics
// and Cloudinary all pass before switching to an enforcing policy. To enforce later, change the
// header key below to "Content-Security-Policy" (keep the value).
const csp = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
  // Next.js hydration + the inline Google Analytics bootstrap need inline scripts; Razorpay may use eval.
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://checkout.razorpay.com https://www.googletagmanager.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  "connect-src 'self' https://*.razorpay.com https://lumberjack.razorpay.com https://www.google-analytics.com https://*.google-analytics.com https://*.analytics.google.com https://www.googletagmanager.com",
  "frame-src https://*.razorpay.com https://api.razorpay.com",
  "worker-src 'self' blob:",
].join("; ");

const nextConfig: NextConfig = {
  // pdfkit reads its font files from disk, so it must not be bundled
  serverExternalPackages: ["pdfkit"],
  // Next's dependency tracer can't see pdfkit's dynamically-loaded standard-font
  // metrics (js/standard-fonts/*.cjs) or AFM data (js/data/*.afm), so on Vercel the
  // serverless bundle ships without them and PDF generation fails with MODULE_NOT_FOUND.
  // Force-include them for every route that renders an invoice PDF:
  //  - /invoice/[id]/pdf          → invoicePdf() directly
  //  - /api/admin/orders/[id]     → setOrderStatus() attaches the invoice to the "shipped" email
  //  - /api/orders, .../cancel, /api/cron/expire-orders → also reach setOrderStatus()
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
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
          { key: "Content-Security-Policy-Report-Only", value: csp },
        ],
      },
    ];
  },
};

export default nextConfig;
