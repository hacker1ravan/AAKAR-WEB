# Backup & Crash Disaster Recovery Runbook

This guide covers protecting the store database against crashes, accidental wipes, bad migrations, or broken deployments, and restoring your exact data (`SiteSettings`, categories, products, variants, banners, coupons, pages, users, addresses, orders, invoice numbers, return requests, reviews, wishlists, and audit logs).

---

## Layer 1 — In-App Admin Snapshots (`/admin/backups`)

1. Sign in as an admin (with 2FA if enabled) and open **System -> Backups** (`/admin/backups`).
2. Under **1. Download backup snapshot**:
   - Choose **Full store backup** (all store, order, customer, and settings data) or **Catalog & settings only** (portable catalog without customer PII).
   - Enter your current admin password to verify authorization and download `aakar-backup-full-YYYYMMDD-HHMMSSZ.json`.
   - Store full backups offline or in encrypted storage (they include user accounts, password hashes, and order addresses).
3. To restore via Admin UI:
   - Open `/admin/backups`, select the `.json` file, and review the parsed snapshot summary.
   - Choose **Merge (safe upsert)** to fill in missing/changed items without deleting newer orders, OR **Full replace** (requires a Full backup) to wipe corrupted/partial data and restore the exact snapshot cleanly inside one atomic transaction.
   - Type `RESTORE` and enter your current admin password.

---

## Layer 2 — Automated Scheduled `pg_dump` (GitHub Actions)

The repository includes `_deploy-later/backup.yml` (nightly scheduled PostgreSQL dump).

1. Move or copy `_deploy-later/backup.yml` to `.github/workflows/backup.yml`.
2. In your GitHub repository **Settings -> Secrets and variables -> Actions**, add `BACKUP_DATABASE_URL` (use your non-pooled / direct Neon PostgreSQL URI).
3. Each night at 02:00 UTC, GitHub Actions saves a compressed `pg_dump` (`backup.dump`) as a workflow artifact (14-day retention).
4. To restore from `backup.dump` manually:
   ```bash
   pg_restore --clean --if-exists --no-owner --dbname="$DIRECT_URL" backup.dump
   ```

---

## Layer 3 — Neon Managed Point-in-Time Recovery (PITR)

If deploying on [Neon](https://neon.tech):

- Neon retains continuous WAL history (window depends on plan).
- If a bad SQL query, migration, or script wipes data:
  1. Open **Neon Console -> Branches -> Restore** (or **Create branch from past timestamp**).
  2. Preview the branched database locally or in a Vercel preview deployment to verify orders and products are intact.
  3. Restore `main` branch or switch `DATABASE_URL` / `DIRECT_URL` to the recovered branch.

---

## Layer 4 — Full Offline CLI Recovery (When Admin UI Is Down)

Keep CLI scripts working even if the web server or login flow cannot boot:

```bash
# Export full JSON backup to ./backups/ (chmod 0600 automatically)
npm run db:backup

# Export catalog-only backup
npx tsx prisma/backup.ts --scope=catalog --out=backups/catalog.json
```

If the database was completely wiped or recreated from scratch:

```bash
# 1. Create empty tables and indexes from Prisma migrations
npx prisma migrate deploy

# 2. (Optional) Apply PostgreSQL Row Level Security helper if enabled
psql "$DIRECT_URL" -f prisma/rls.sql

# 3. Restore exact snapshot (automatically resets PostgreSQL Order.invoiceNo sequence)
npm run db:restore -- --file=backups/aakar-backup-full-YYYYMMDD-HHMMSSZ.json --mode=replace --yes
```

> **Important notes on full recovery:**
> - **Images:** Product, category, and banner image URLs live on Cloudinary; keep the same Cloudinary account intact so all image URLs work immediately after DB restore.
> - **Environment secrets:** Keep `NEXTAUTH_SECRET` and `TWO_FACTOR_KEY` saved in a password manager and Vercel project settings so restored user sessions and encrypted admin 2FA secrets stay valid.
> - **Invoice sequence:** Both UI restore and `npm run db:restore` automatically reset `"Order_invoiceNo_seq"` to `MAX("invoiceNo") + 1`, so new customer orders never collide on unique invoice numbers.
