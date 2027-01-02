-- PostgreSQL Row-Level Security (RLS) defense-in-depth script for Neon / PostgreSQL.
--
-- Why this is kept as an explicit SQL script instead of an automatic Prisma migration:
-- Prisma connects directly using DATABASE_URL. If DATABASE_URL uses the table owner
-- (e.g. Neon's default neondb_owner), PostgreSQL table owners bypass RLS unless
-- FORCE ROW LEVEL SECURITY is enabled, so enabling RLS safely blocks unauthorized
-- PostgREST / Neon Data API roles (anon / authenticated) without breaking Prisma.
-- Conversely, if your DATABASE_URL uses a separate restricted non-owner role, grant that
-- role BYPASSRLS (or add explicit policies for it) BEFORE running this script.
--
-- Apply manually against PostgreSQL when using Neon Data API or external DB roles:
--   psql "$DIRECT_URL" -f prisma/rls.sql

BEGIN;

-- Sensitive account, order, auth, audit, and config tables: default-deny for non-owner roles.
ALTER TABLE "User" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Address" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Order" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "OrderItem" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "OrderEvent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ReturnRequest" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Coupon" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PasswordReset" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "EmailVerification" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "RateLimit" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AuditLog" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Wishlist" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SiteSettings" ENABLE ROW LEVEL SECURITY;

-- Public-facing catalog/content tables: enable RLS and allow only active/approved reads if
-- a non-owner role (such as Neon Data API / PostgREST) ever queries them directly.
ALTER TABLE "Product" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS product_public_read ON "Product";
CREATE POLICY product_public_read ON "Product"
  FOR SELECT
  USING ("active" = true);

ALTER TABLE "Variant" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS variant_public_read ON "Variant";
CREATE POLICY variant_public_read ON "Variant"
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM "Product" p
      WHERE p."id" = "Variant"."productId" AND p."active" = true
    )
  );

ALTER TABLE "Category" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS category_public_read ON "Category";
CREATE POLICY category_public_read ON "Category"
  FOR SELECT
  USING ("active" = true);

ALTER TABLE "Banner" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS banner_public_read ON "Banner";
CREATE POLICY banner_public_read ON "Banner"
  FOR SELECT
  USING ("active" = true);

ALTER TABLE "Review" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS review_public_read ON "Review";
CREATE POLICY review_public_read ON "Review"
  FOR SELECT
  USING ("status" = 'approved');

ALTER TABLE "Page" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS page_public_read ON "Page";
CREATE POLICY page_public_read ON "Page"
  FOR SELECT
  USING (true);

COMMIT;
