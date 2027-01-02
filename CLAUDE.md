# AAKAR-WEB — Project Guide & Architecture Map

> This file is the permanent map of the codebase. Trust it to locate files **without re-scanning**.
> If something here no longer matches the code, fix the code reference AND update this map in the same change.

---

## 🔒 UI ONLY RULE (strict, permanent)

> **When improving UI/UX, modify ONLY visual styling, CSS, Tailwind classes, and layout. NEVER alter business logic, state, props, APIs, or backend code.**

Concretely, a "UI/UX improvement" may touch: Tailwind/`className` values, `app/globals.css`, layout/markup structure, CSS animations/keyframes, design tokens, and presentational wrapper components. It must **not** change: React state or hooks behavior, component prop shapes/contracts, event-handler logic, data fetching, `lib/**`, `app/api/**`, `prisma/**`, auth, pricing, or any server code. If a visual change seems to require a logic change, **STOP and ask first**.

---

## Stack

- **Next.js 15** (App Router, RSC) · **React 19** · **TypeScript** · **Tailwind CSS v4** (`@tailwindcss/postcss`)
- **Prisma** + **PostgreSQL** · **NextAuth** (credentials + TOTP 2FA) · **Razorpay** + **PhonePe** (payments; chosen at checkout) · **Cloudinary** (images) · **Nodemailer** email (**Brevo** or **Zoho** SMTP, switched by `EMAIL_PROVIDER`) · **pdfkit**/**qrcode** (invoices/labels) · **zod** (validation)
- Scripts: `dev`, `build`, `typecheck` (`tsc --noEmit`), `deploy-build` (`prisma migrate deploy && next build`), `db:migrate`, `db:seed`, `db:demo`, `test`, `test:e2e`.
- **Deploy:** Vercel, production branch = `main`, project `aakar-web-k1zu` (prod URL `https://aakar-web-k1zu.vercel.app/`). `vercel.json` sets build command to `deploy-build` so migrations apply on deploy.

> Local note: this EC2 box's `node_modules` is often broken (Prisma client not generated) → `tsc` shows env-only `implicit any` / `@prisma/client` noise. Vercel builds clean. Verify touched files have **no NEW** errors beyond that baseline.

---

## Directory layout (top level)

```
app/            Routes (App Router): (store) storefront, admin, auth pages, api/
components/     React components: storefront (root), admin/, ui/ primitives
lib/            Business logic & server helpers (pricing, Redis cache, Argon2id, RBAC, Brotli, telemetry, resilience, jobQueue, …)
prisma/         schema.prisma + migrations/ + seeds + rls.sql (opt-in PostgreSQL RLS script)
middleware.ts   Enforces HTTPS (prod), API CORS/same-origin guard, X-Request-Id injection, and /admin/** RBAC/2FA/noindex
next.config.ts  Enforced CSP, CORP/COOP/HSTS/noindex headers, image config, production hard-defaults
instrumentation.ts  Next.js server boot hook (unhandled error logging + OpenTelemetry flush)
app/globals.css Design system: tokens, .btn/.chip/.card, utilities, keyframes, View Transitions
app/layout.tsx  Root layout — injects admin-editable brand tokens onto <body>
.github/workflows/  CI (ci.yml), scheduled automated DB backups (backup.yml), automated rollbacks (rollback.yml)
_deploy-later/  Multi-upstream load-balanced Nginx template (nginx.conf), cron & backup templates
```

---

## Route map (pages → file paths)

### Storefront — `app/(store)/` (wrapped by `app/(store)/layout.tsx` = Header + Footer + providers)
```
/                      (store)/page.tsx            Home: hero (BannerSlider OR HeroEditorial fallback) + category grid + new arrivals
/products              (store)/products/page.tsx   Catalog (filters by category/search)
/products/[id]         (store)/products/[id]/page.tsx  PDP: gallery, add-to-cart, reviews, size chart
/cart                  (store)/cart/page.tsx       Cart (client; CartProvider + localStorage)
/checkout              (store)/checkout/page.tsx   Checkout → quote → pay online (Razorpay modal OR PhonePe redirect) / COD
/checkout/phonepe-return  (store)/checkout/phonepe-return/page.tsx  Lands here after PhonePe redirect: confirms status, clears cart, forwards
/wishlist              (store)/wishlist/page.tsx   Wishlist (WishlistProvider)
/orders, /orders/[id]  (store)/orders/...          Order history + detail
/account               (store)/account/page.tsx    + ProfileForm, PasswordForm, AddressBook, PrivacyForm
/track/[token]         (store)/track/[token]/page.tsx  Public order tracking by token
/[slug]                (store)/[slug]/page.tsx      CMS pages (Page model) + ContactForm
/return-policy         (store)/return-policy/page.tsx
```

### Admin — `app/admin/` (wrapped by `app/admin/layout.tsx`; protected by `middleware.ts` + server-side `requireAdminPage` + `lib/rbac.ts`)
```
/admin                 admin/page.tsx              Dashboard (Charts)
/admin/products        + products/new, products/[id], ProductForm.tsx
/admin/categories, /admin/banners, /admin/coupons, /admin/pages (+ [slug])
/admin/orders (+ [id], orders/[id]/label = shipping label w/ QR)
/admin/customers (+ [id]), /admin/returns, /admin/reviews
/admin/sales, /admin/low-stock, /admin/activity (audit log), /admin/observability (p95, traces, breakers, queues)
/admin/settings        Branding/theming, couriers, etc.
/admin/security        2FA setup/disable/recovery
/admin/users           Team & RBAC role assignment (admin only)
```

### Auth & standalone (outside store/admin layouts)
```
/login /register /forgot-password /reset-password /verify-email   (each has page.tsx + a *Form/*Client client component)
/invoice/[id]          invoice/[id]/page.tsx + PrintButton + pdf/route.ts (PDF)
app/layout.tsx (root), app/providers.tsx (SessionProvider etc.), app/robots.ts, app/sitemap.ts
app/error.tsx, app/global-error.tsx, app/not-found.tsx
```

---

## API map — `app/api/**/route.ts` (grouped)

```
health/      route                       (DB + Redis + circuit-breaker readiness/liveness probe)
auth/        [...nextauth], register, forgot-password, reset-password, verify-email, resend-verification
account/     profile, password, addresses(+[id]), delete, export            (self-service, requireUser)
cart/        validate                                                        (reconcile stale localStorage cart)
checkout/    quote                       → lib/pricing  (preview totals)
payment/     create-order, verify        → Razorpay + HMAC (lib/crypto, lib/razorpay)
             phonepe/create, phonepe/status → PhonePe redirect flow (lib/phonepe, pg-sdk-node)
orders/      route (create), [id]/cancel → lib/pricing, lib/stock (Idempotency-Key + rollback-safe)
returns/     route                        (one ReturnRequest per order; refund guard)
reviews/, wishlist/, contact/, pincode/, products(+[id])   (paginated + compressed)
webhooks/    razorpay                     (payment backstop, HMAC-verified)
             phonepe                      (payment backstop, SDK validateCallback)
cron/        expire-orders               → lib/expiry (stateless lease + release stock on unpaid orders)
             jobs                        → lib/jobQueue (drain background queue jobs + DLQ retries)
             backup                      → lib/backup (scheduled automated catalog/full backup + retention)
admin/       products, categories, banners, coupons, orders(+[id],export), customers(+[id],export),
             returns(+[id]), reviews(+[id]), pages/[slug], variants/[id], settings, upload (Cloudinary + WebP + magic-byte check),
             low-stock, activity, observability, backup(+restore w/ pre-restore rollback snapshot), users(+[id]), security/(setup|enable|disable|recovery)   (RBAC via adminRoute)
invoice/[id]/pdf
```
Guards: `lib/rbac.ts`, `lib/requireUser.ts`, `lib/requireAdmin.ts`, `lib/orderAccess.ts` (owner | staff w/ orders:read | token). Params & route wrapper: `lib/api.ts` + `lib/apiHandler.ts` (Next 15 Promise params, timeouts, OTel spans, structured logging, p95 latency tracking, Idempotency-Key, rate-limit, RBAC, auto Brotli/gzip via `lib/compress.ts`). Validation: `lib/schemas.ts` (zod) + `lib/sanitize.ts`. CAPTCHA: `lib/captcha.ts` + `components/TurnstileWidget.tsx` (dormant until `TURNSTILE_*` env keys are set).

---

## Components (`components/`)

```
Storefront (root):
  Header, HeaderActions, MobileMenu, Footer            Chrome / nav
  BannerSlider      Homepage hero carousel (admin banners) — VISUALLY polished, logic locked
  HeroEditorial     No-banner fallback hero (image + serif headline + CTA)
  ProductCard, ProductGallery, Photo, Price            Product display (Photo wraps Cloudinary via lib/img)
  AddToCart, CartProvider  (cart state + localStorage, optimistic UI)
  HeartButton, WishlistProvider                        Wishlist (optimistic toggle)
  Reviews, ReviewForm · SizeChart · PincodeCheck · StateSelect
  OrderView, OrderActions, ReturnForm, PrintButton
  PageTransition, NavigationFeedback, ToastProvider    Smooth route transitions, nav progress & global pop-up toasts
  TurnstileWidget · WhatsAppButton · ConsentAnalytics, CookieSettings    CAPTCHA / FAB / consent

admin/ : AdminNav (sidebar + mobile drawer), Charts, DataTable, ExportOrders, StatusBadge, BackupsClient
ui/    : Button (ButtonLink + variants), Card, Badge, EmptyState, Skeleton, fields (TextField/ColorField/ImageField/FormMessage)
```
Shared form plumbing: `lib/hooks.ts` (`useForm`, `useAction` w/ toast feedback) + `components/ui/fields.tsx` `FormMessage` (role=alert/status) + `components/ToastProvider.tsx` (`toast`). Client data fetch: `lib/fetcher.ts`.

---

## Data model (Prisma) — `prisma/schema.prisma`

```mermaid
erDiagram
  User ||--o{ Order : places
  User ||--o{ Address : has
  Product ||--o{ Variant : has
  Product ||--o{ Review : has
  Order ||--o{ OrderItem : contains
  Order ||--o{ OrderEvent : logs
  Order ||--o{ ReturnRequest : "0..1"
  Category }o..o{ Product : "by name string"
```

- **User** — role (customer/admin/manager/support/editor/guest/deleted), Argon2id password (`lib/password.ts`, with lazy legacy bcrypt verification & auto-rehash on login), `sessionVersion` (force-logout), TOTP 2FA (`totpSecret` encrypted, `recoveryCodes` hashed), `emailVerified`.
- **Product** — price in paise (Int), `images[]`, `category` (string → Category.name, not FK), `gstRate`/`hsnCode`; **Variant** (size/color/stock).
- **Category** — unique name, `active` (inactive ⇒ products not for sale), `position`, `sizeChart`.
- **Order** — status, `paymentMethod` (`online`/`cod`; both Razorpay & PhonePe are `online`), money fields in paise (subtotal/shipping/discount/codFee/total), `razorpayOrderId`/`razorpayPaymentId`, `phonepeMerchantOrderId` (unique, = order id)/`phonepeTransactionId`, shipping+GST state, tracking; `accessToken` (guest link), `invoiceNo` (autoincrement). **OrderItem** (snapshotted name/price/gst), **OrderEvent** (status history).
- **ReturnRequest** — `@@unique([orderId])` = one per order (blocks double-refund race).
- **Coupon** — type/value/minOrder/maxDiscount/usage + perUserLimit/usedCount.
- **Banner** — imageUrl/title/subtitle/buttonText/linkUrl/position/active/starts-ends (drives BannerSlider).
- **Review** (`@@unique([productId,userId])`, status pending/approved), **Wishlist** (`@@unique([userId,productId])`), **Page** (CMS slug), **Address**.
- **Auth/infra:** PasswordReset, EmailVerification, RateLimit (Postgres fallback when Redis unconfigured), AuditLog.
- **SiteSettings** — single row; **all branding is admin-editable**: siteName, tagline, logoUrl, primary/secondary/accent/background/surface/text/border colors, announcement, couriers, etc.

---

## Key flows

**Checkout → payment (money = `lib/pricing.ts`, the single source of truth):**
```mermaid
flowchart LR
  Cart[Cart client + localStorage] --> V[/api/cart/validate/]
  Cart --> Q[/api/checkout/quote/] --> P1[lib/pricing]
  Cart --> ORD0[/api/orders → Order pending + decrement stock/]
  ORD0 -->|gateway=razorpay| CO[/api/payment/create-order/] --> RZ((Razorpay modal))
  RZ --> VF[/api/payment/verify/] -->|HMAC ok| PAID[Order paid]
  RZ -.backstop.-> WH[/api/webhooks/razorpay/]
  ORD0 -->|gateway=phonepe| PC[/api/payment/phonepe/create/] --> PP((PhonePe redirect))
  PP --> RET[/checkout/phonepe-return → /api/payment/phonepe/status/] -->|COMPLETED| PAID
  PP -.backstop.-> WH2[/api/webhooks/phonepe/]
  P1 --- ORD0
```
The order is created first (status `pending`); the **gateway is chosen at the payment step**, not at order creation, so `paymentMethod` stays `online`/`cod` and pricing/expiry/COD logic is gateway-agnostic. `lib/pricing.ts` computes subtotal/coupon/shipping/COD/total and is imported by `checkout/quote`, `orders`, `pincode`. Razorpay: HMAC in `lib/crypto.ts`, client created lazily in `lib/razorpay.ts`, in-page modal (public `keyId` supplied by `/api/payment/create-order` via server-side `RAZORPAY_KEY_ID`). PhonePe: `lib/phonepe.ts` (lazy `pg-sdk-node` Standard Checkout v2, sandbox unless `PHONEPE_ENV=production`), redirect flow, `lib/orders.markOrderPaidPhonePe` mirrors `markOrderPaid`. Both gateways are dormant until their env keys are set. Unpaid orders expire via `api/cron/expire-orders` → `lib/expiry.ts` (releases stock).

**Auth / RBAC admin gate:** NextAuth credentials (RFC 9106 Argon2id via `lib/password.ts`, with explicit secure cookies `__Secure-next-auth.session-token` / `__Host-next-auth.csrf-token` on HTTPS) → optional 2FA (`lib/auth.ts`, `lib/totp.ts`). `middleware.ts` guards `/admin/**` for RBAC staff roles (`admin`/`manager`/`support`/`editor`; if `ADMIN_REQUIRE_2FA=1`, non-2FA staff are forced to `/admin/security`), checks section permissions via `requiredPermissionForAdminPath`, and locks down `/api/**` CORS/same-origin. Server pages re-check via `lib/requireAdmin.requireAdminPage(path, perm)` and routes via `adminRoute(..., { permission })` / `requireAdminAny(perm)`.

**Returns/refunds:** `api/returns` creates one ReturnRequest/order; admin resolves in `api/admin/returns/[id]` (refund is full-order-total only). Cancelling a paid order restocks cleanly (batched PostgreSQL `UNNEST` update) but does **not** auto-refund (staff nudged to refund manually in the payment gateway — Razorpay or PhonePe).

**Email transport:** `lib/mailer.ts` is provider-agnostic: `EMAIL_PROVIDER` (`brevo` default, or `zoho`) picks the Nodemailer transport; the other configured provider is an automatic fallback on send failure. Brevo = `SMTP_*`; Zoho = `ZOHO_SMTP_HOST`/`ZOHO_SMTP_PORT`/`ZOHO_EMAIL`/`ZOHO_APP_PASSWORD` (From forced to `ZOHO_EMAIL`). This is transport only — templates and triggers are unchanged.

---

## Business-logic layer (`lib/`) — responsibilities

| File | Responsibility |
|---|---|
| `pricing.ts` | **Totals**: subtotal, coupon, shipping, COD fee, total. Rejects inactive-category lines. |
| `catalog.ts`, `redis.ts` | Cross-request `unstable_cache` + Redis cache (`UPSTASH_REDIS_REST_*` / `REDIS_URL`) with O(1) tag-version invalidation + `revalidateCatalog`. |
| `prisma.ts` | Prisma primary singleton + `DATABASE_READ_REPLICAS` read-replica load balancing (`prismaRead` / `runReadQuery`) with failover. |
| `password.ts`, `auth.ts`, `totp.ts`, `crypto.ts` | RFC 9106 Argon2id hashing + legacy bcrypt auto-rehash, NextAuth config + secure cookies + 2FA + secret encryption/HMAC. |
| `rbac.ts`, `requireUser.ts`, `requireAdmin.ts`, `orderAccess.ts` | Granular RBAC matrix (`admin`/`manager`/`support`/`editor`/`customer`) + API/RSC access guards. |
| `schemas.ts`, `sanitize.ts`, `captcha.ts`, `api.ts`, `apiHandler.ts`, `compress.ts`, `safeNext.ts` | zod validation, control-char/URL sanitization, Turnstile CAPTCHA, `withApiHandler`/`adminRoute` (RBAC + timeouts + OTel spans + p95 + idempotency + Brotli/gzip), safe redirects. |
| `logger.ts`, `telemetry.ts`, `metrics.ts`, `timeout.ts` | Structured JSON logger (`AsyncLocalStorage` correlation + PII redaction), W3C `traceparent` + OTLP span export, p50/p95/p99 latency tracking, API timeout guards. |
| `circuitBreaker.ts`, `resilience.ts`, `loadBalancer.ts`, `idempotency.ts`, `jobQueue.ts` | 3-state circuit breakers, LIFO compensating rollbacks (`withRollback`), EWMA pool load balancing, Redis/Postgres idempotency keys, background job queue + DLQ. |
| `razorpay.ts`, `phonepe.ts`, `pricing.ts`, `gst.ts`, `invoice.ts`, `invoicePdf.ts` | Payment gateways (Razorpay client; PhonePe `pg-sdk-node` client, circuit-broken & timeout-guarded), GST (CGST/SGST/IGST), invoices/PDF. |
| `img.ts`, `cloudinary.ts` | Cloudinary URLs (`f_auto,q_auto` WebP/AVIF negotiation, used by `Photo`) + secure Cloudinary WebP upload client. |
| `mailer.ts`, `verification.ts`, `token.ts`, `monitor.ts` | Email transport (Brevo/Zoho via `EMAIL_PROVIDER` + fallback + async job queue; templates untouched), email-verification links, random tokens, structured error alerts. |
| `settings.ts`, `pages.ts`, `couriers.ts`, `constants.ts`, `format.ts`, `csv.ts`, `customers.ts` | Cached settings/CMS with Redis + tag invalidation + `resolveSiteUrl` HTTPS fallback, courier tracking links, constants, IST dates, CSV export, DB-paginated customer aggregation. |
| `stock.ts`, `expiry.ts`, `orders.ts`, `rateLimit.ts`, `hooks.ts`, `fetcher.ts` | Low-stock alerts, stateless-leased order expiry, batched order helpers, Redis-backed (+ Postgres fallback) rate limiting; client `useForm`/`useAction`/`useDebouncedValue`, `fetcher` (with `AbortSignal` + idempotency keys). |

---

## Design system / theming (where ALL UI styling lives)

- **`app/globals.css`** — CSS tokens, component classes (`.btn` + variants, `.chip`, `.card`, `.surface`, `.container-x`, `.eyebrow`, `.link-underline`, `.table`, etc.), utilities, View Transitions (`@view-transition`, `.page-enter-active`), `scrollbar-gutter: stable`, and `@keyframes` (incl. `bannerDotFill`, `bannerKenBurns`). A global `prefers-reduced-motion` rule (near top) disables all animation/transition.
- **`app/layout.tsx`** — injects admin-editable brand vars onto `<body>`: `--primary/--secondary/--accent`, `--bg`, `--surface` (+ derived `--surface-2`), `--ink` (+ derived `--ink-soft`/`--muted`), `--line` (+ derived `--line-strong`), from `SiteSettings`.
- Prefer these tokens/classes over raw hex/Tailwind colors. Headlines use `font-serif`.

---

## Conventions

- **Money is in paise (Int)** everywhere. Format via `lib/format.ts`.
- `category` on Product is a **string** matching `Category.name` (no FK) — filter by name.
- Commits for UI work are authored `Parth Parmar <parthparmar84248@gmail.com>` + trailer `Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>`. Don't commit `.gitignore` churn or `.claude/`.
- Don't auto-merge to `main` without the user's OK (main deploys to production).

### Admin Operations, Analytics & Backup Additions
- **Queue Counts & Daily Alerts**: [lib/adminAlerts.ts](lib/adminAlerts.ts) computes live sidebar badges (`alerts`, `toShip`, `returnsPending`, `reviewsPending`, `lowStock`) consumed by [app/admin/layout.tsx](app/admin/layout.tsx) and [components/admin/AdminNav.tsx](components/admin/AdminNav.tsx), and feeds the consolidated operations view at `/admin/alerts` ([app/admin/alerts/page.tsx](app/admin/alerts/page.tsx) + [components/admin/AlertQuickActions.tsx](components/admin/AlertQuickActions.tsx)).
- **Enhanced Analytics**: [app/admin/page.tsx](app/admin/page.tsx) adds Today / 7d / 30d / All-time KPIs, period comparisons, order status pipeline, 7-day trend chart, and recent paid orders; [app/admin/sales/page.tsx](app/admin/sales/page.tsx) adds prior-period deltas, Online vs COD mix, repeat buyers, cancellation/return rates, top states, and coupon redemptions.
- **Database Backup & Crash Recovery**:
  - [lib/backup.ts](lib/backup.ts) defines `BACKUP_VERSION`, `backupPayloadSchema`, `getDatabaseCounts`, `createBackupPayload` (`"full"` | `"catalog"`), batched/transactional FK-safe `restoreBackupPayload` (`"merge"` | `"replace"` with parameterized PostgreSQL sequence resets), and automated compressed backup snapshots (`runAutomatedBackup` / `getAutomatedBackupHistory`).
  - Admin endpoints [app/api/admin/backup/route.ts](app/api/admin/backup/route.ts) (`GET` counts + history, `POST` password-verified export) and [app/api/admin/backup/restore/route.ts](app/api/admin/backup/restore/route.ts) (`POST` password + `"RESTORE"` verified transactional restore with pre-restore rollback snapshot & cache revalidation), exposed in the UI at `/admin/backups` ([app/admin/backups/page.tsx](app/admin/backups/page.tsx) + [components/admin/BackupsClient.tsx](components/admin/BackupsClient.tsx)).
  - CLI recovery scripts [prisma/backup.ts](prisma/backup.ts) (`npm run db:backup`) and [prisma/restore.ts](prisma/restore.ts) (`npm run db:restore`), documented in [docs/BACKUP-RESTORE.md](docs/BACKUP-RESTORE.md).
- **Performance & Security Hardening (FAST & SECURE)**:
  - **Redis caching (`lib/redis.ts`) + Brotli (`lib/compress.ts`)**: `settings`, `catalog`, and `pages` read through Redis when configured (`UPSTASH_REDIS_REST_*` / `KV_REST_API_*` / `REDIS_URL`) with O(1) tag-version invalidation; `adminRoute` & large JSON endpoints negotiate `br`/`gzip` compression (`compressedOk`/`withCompression`).
  - **Pagination & N+1 elimination**: Storefront (`products`, `wishlist`, `orders`) and APIs (`products`, `wishlist`, `reviews`, `admin/*`) enforce bounded page sizes + total metadata; order stock decrement/restock, product variant updates, and backup restore batch DB mutations via PostgreSQL `UNNEST` / parallel chunks, and customer spend/order sorting runs in DB SQL.
  - **Images, WebP & Debounced Search**: Admin uploads convert to WebP client-side (`components/ui/fields.tsx`) and server-side on Cloudinary (`app/api/admin/upload/route.ts`); non-hero images default to `loading="lazy" decoding="async"`; storefront/admin searches debounce (`useDebouncedValue`, 350ms) with `AbortSignal` cancellation.
  - **RBAC, Argon2id, Rate Limits & SQLi Safety**: All passwords hash with RFC 9106 Argon2id (`lib/password.ts`); rate limits (`lib/rateLimit.ts`) use Redis with Postgres fallback across auth, webhooks, exports, and admin routes; Razorpay public key loads from server `RAZORPAY_KEY_ID`; `$executeRawUnsafe`/`$queryRawUnsafe` eliminated; RBAC team role assignment lives at `/admin/users` + `/api/admin/users/**`.
- **Instant Navigation & Anti-Double-Click Guards**:
  - [components/NavigationFeedback.tsx](components/NavigationFeedback.tsx) (mounted inside [app/providers.tsx](app/providers.tsx)) renders a top route-progress indicator on internal `<Link>` clicks and programmatic `startNavigationFeedback(...)` calls, dims clicked links via `data-navigating="true"`, and blocks duplicate clicks to the same destination until navigation completes.
  - Layout-matched `loading.tsx` skeletons live in [app/(store)/loading.tsx](app/(store)/loading.tsx), [app/(store)/products/loading.tsx](app/(store)/products/loading.tsx), [app/(store)/products/[id]/loading.tsx](app/(store)/products/[id]/loading.tsx), [app/(store)/cart/loading.tsx](app/(store)/cart/loading.tsx), [app/(store)/checkout/loading.tsx](app/(store)/checkout/loading.tsx), [app/(store)/orders/loading.tsx](app/(store)/orders/loading.tsx), [app/(store)/orders/[id]/loading.tsx](app/(store)/orders/[id]/loading.tsx), [app/(store)/track/[token]/loading.tsx](app/(store)/track/[token]/loading.tsx), [app/(store)/wishlist/loading.tsx](app/(store)/wishlist/loading.tsx), [app/(store)/account/loading.tsx](app/(store)/account/loading.tsx), [app/(store)/[slug]/loading.tsx](app/(store)/[slug]/loading.tsx), and `app/admin/**/loading.tsx`, plus filter pending states in [components/ProductsFilterForm.tsx](components/ProductsFilterForm.tsx).
  - Synchronous in-flight/cooldown click locks protect `AddToCart`, `HeartButton` / `WishlistProvider`, `CartPage`, `Checkout`, `OrderActions`, `PincodeCheck`, `HeaderActions` / `MobileMenu` Logout, `LoginForm` / `RegisterForm` / `ResetForm`, `AddressBook`, and admin row mutation actions.
- **Reliability, UI Polish & Scalability (RELIABLE, PRETTY, SCALABLE)**:
  - **Observability, Tracing & Structured Logging**: [lib/logger.ts](lib/logger.ts) propagates correlation/trace context via `AsyncLocalStorage` and redacts PII/secrets; [lib/telemetry.ts](lib/telemetry.ts) implements W3C `traceparent` spans with OTLP/HTTP export (`OTEL_EXPORTER_OTLP_ENDPOINT`); [lib/metrics.ts](lib/metrics.ts) tracks per-route `p50`/`p95`/`p99` latency & alert thresholds (`API_P95_ALERT_MS`). Surfaced via `/api/admin/observability` and `/admin/observability`.
  - **Timeouts, Automated Rollbacks & Backups**: [lib/apiHandler.ts](lib/apiHandler.ts) & [lib/timeout.ts](lib/timeout.ts) enforce route/payment/upload timeouts (`504`); [lib/resilience.ts](lib/resilience.ts) provides LIFO compensating rollback stacks (`withRollback`), used across checkout/orders/restore (pre-restore snapshot + rollback); `/api/cron/backup` and `.github/workflows/backup.yml` automate scheduled DB backups while `.github/workflows/rollback.yml` automates post-deploy rollback triggers on failed `/api/health` checks; `npm test` runs `node:test` integration suites ([tests/integration.test.mjs](tests/integration.test.mjs)).
  - **Stateless Horizontal Scaling, Queues, Circuit Breakers & Idempotency**: [lib/circuitBreaker.ts](lib/circuitBreaker.ts) wraps Razorpay/PhonePe/SMTP/Cloudinary; [lib/idempotency.ts](lib/idempotency.ts) enforces `Idempotency-Key` deduplication via Redis/PostgreSQL `RateLimit`; [lib/jobQueue.ts](lib/jobQueue.ts) offloads SMTP/notifications to Redis + `after()` + `/api/cron/jobs`; [lib/prisma.ts](lib/prisma.ts) + [lib/loadBalancer.ts](lib/loadBalancer.ts) + `_deploy-later/nginx.conf` balance read replicas & stateless nodes; [lib/expiry.ts](lib/expiry.ts) coordinates replicas via distributed leases.
  - **Responsive UI, Transitions, Optimistic UI, Skeletons, Empty States & CLS Guards**: [components/PageTransition.tsx](components/PageTransition.tsx), [components/ui/EmptyState.tsx](components/ui/EmptyState.tsx), [components/ui/Skeleton.tsx](components/ui/Skeleton.tsx), [components/ToastProvider.tsx](components/ToastProvider.tsx) (Top-Layer Popover toast stack for Add to Cart, cart Undo/reconciliation, wishlist, checkout coupons/addresses, WebP uploads, auth, backups & `useAction` forms), optimistic wishlist/cart/order/review/address UI updates, `scrollbar-gutter: stable`, explicit aspect ratios (`Photo`, heroes), and 44px touch targets on coarse pointers.
