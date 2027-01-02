import crypto from "node:crypto";
import zlib from "node:zlib";
import { promisify } from "node:util";
import { z } from "zod";
import type { Prisma, PrismaClient } from "@prisma/client";
import { audit } from "./audit";
import { withCircuitBreaker } from "./circuitBreaker";
import { logger } from "./logger";
import { isRedisConfigured, redisGet, redisSet } from "./redis";

export const BACKUP_VERSION = 1;
export const MAX_BACKUP_BYTES = 25 * 1024 * 1024; // 25 MB safety limit

export type BackupScope = "full" | "catalog";
export type RestoreMode = "merge" | "replace";

const reqDate = z
  .union([
    z.date(),
    z.string().min(4).max(64).refine((v) => !Number.isNaN(Date.parse(v)), "Invalid date"),
  ])
  .transform((v) => (v instanceof Date ? v : new Date(v)));

const optDate = z
  .union([
    z.date(),
    z.string().min(4).max(64).refine((v) => !Number.isNaN(Date.parse(v)), "Invalid date"),
    z.null(),
    z.undefined(),
  ])
  .transform((v) => (v == null ? null : v instanceof Date ? v : new Date(v)));

const siteSettingsSchema = z.object({
  id: z.string().min(1).max(40),
  siteName: z.string().max(200),
  tagline: z.string().max(400),
  logoUrl: z.string().max(2000),
  faviconUrl: z.string().max(2000),
  primaryColor: z.string().max(40),
  secondaryColor: z.string().max(40),
  accentColor: z.string().max(40),
  backgroundColor: z.string().max(40).default("#fdfcfa"),
  surfaceColor: z.string().max(40).default("#ffffff"),
  textColor: z.string().max(40).default("#1c1917"),
  borderColor: z.string().max(40).default("#ebe7e1"),
  metaTitle: z.string().max(300),
  metaDescription: z.string().max(600),
  metaKeywords: z.string().max(600),
  ogImageUrl: z.string().max(2000),
  siteUrl: z.string().max(500),
  allowIndexing: z.boolean(),
  googleAnalyticsId: z.string().max(100),
  searchConsoleCode: z.string().max(200),
  contactEmail: z.string().max(200),
  contactPhone: z.string().max(50),
  address: z.string().max(1000),
  instagramUrl: z.string().max(500),
  facebookUrl: z.string().max(500),
  announcement: z.string().max(500),
  maintenanceMode: z.boolean(),
  maintenanceMessage: z.string().max(1000),
  returnWindowDays: z.number().int().min(0).max(365),
  returnPolicy: z.string().max(5000),
  shippingFlatRate: z.number().int().min(0),
  freeShippingAbove: z.number().int().min(0),
  lowStockThreshold: z.number().int().min(0).max(1000),
  codEnabled: z.boolean(),
  codFee: z.number().int().min(0),
  codMaxOrder: z.number().int().min(0),
  deliveryPincodes: z.string().max(50000),
  codPincodes: z.string().max(50000),
  gstin: z.string().max(40),
  invoicePrefix: z.string().max(40),
  gstOnShipping: z.number().int().min(0).max(100),
  whatsappNumber: z.string().max(50),
  couriers: z.string().max(5000),
  updatedAt: reqDate,
});

const categorySchema = z.object({
  id: z.string().min(1).max(100),
  name: z.string().min(1).max(120),
  imageUrl: z.string().max(2000),
  position: z.number().int(),
  active: z.boolean(),
  codAvailable: z.boolean(),
  sizeChart: z.string().max(20000),
});

const productSchema = z.object({
  id: z.string().min(1).max(100),
  name: z.string().min(1).max(300),
  description: z.string().max(20000),
  price: z.number().int().min(0),
  comparePrice: z.number().int().min(0),
  category: z.string().max(120),
  images: z.array(z.string().max(2000)).max(30),
  codAvailable: z.boolean(),
  active: z.boolean(),
  gstRate: z.number().int().min(0).max(100),
  hsnCode: z.string().max(40),
  createdAt: reqDate,
});

const variantSchema = z.object({
  id: z.string().min(1).max(100),
  size: z.string().max(40),
  color: z.string().max(60),
  stock: z.number().int().min(0),
  productId: z.string().min(1).max(100),
});

const bannerSchema = z.object({
  id: z.string().min(1).max(100),
  imageUrl: z.string().max(2000),
  title: z.string().max(300),
  subtitle: z.string().max(500),
  buttonText: z.string().max(100),
  linkUrl: z.string().max(2000),
  position: z.number().int(),
  active: z.boolean(),
  startsAt: optDate,
  endsAt: optDate,
});

const couponSchema = z.object({
  id: z.string().min(1).max(100),
  code: z.string().min(1).max(60),
  type: z.string().max(40),
  value: z.number().int().min(0),
  minOrder: z.number().int().min(0),
  maxDiscount: z.number().int().min(0),
  usageLimit: z.number().int().min(0),
  perUserLimit: z.number().int().min(0),
  usedCount: z.number().int().min(0),
  expiresAt: optDate,
  active: z.boolean(),
});

const pageSchema = z.object({
  id: z.string().min(1).max(100),
  slug: z.string().min(1).max(120),
  title: z.string().max(300),
  content: z.string().max(200000),
});

const userSchema = z.object({
  id: z.string().min(1).max(100),
  email: z.string().min(3).max(320),
  password: z.string().max(300),
  name: z.string().max(200).nullable().optional().transform((v) => v ?? null),
  role: z.string().max(40),
  emailVerified: optDate,
  sessionVersion: z.number().int().min(0).default(0),
  totpSecret: z.string().max(500).nullable().optional().transform((v) => v ?? null),
  totpEnabled: z.boolean().default(false),
  totpLastStep: z.number().int().min(0).default(0),
  recoveryCodes: z.array(z.string().max(200)).max(32).default([]),
  createdAt: reqDate,
});

const addressSchema = z.object({
  id: z.string().min(1).max(100),
  userId: z.string().min(1).max(100),
  label: z.string().max(100),
  name: z.string().max(200),
  phone: z.string().max(40),
  pincode: z.string().max(20),
  state: z.string().max(100),
  address: z.string().max(1000),
  isDefault: z.boolean(),
  createdAt: reqDate,
});

const orderSchema = z.object({
  id: z.string().min(1).max(100),
  userId: z.string().min(1).max(100),
  accessToken: z.string().min(1).max(200),
  invoiceNo: z.number().int().min(1),
  status: z.string().max(40),
  paymentMethod: z.string().max(40),
  subtotal: z.number().int().min(0),
  shipping: z.number().int().min(0),
  discount: z.number().int().min(0),
  codFee: z.number().int().min(0),
  couponCode: z.string().max(60),
  total: z.number().int().min(0),
  razorpayOrderId: z.string().max(200).nullable().optional().transform((v) => v ?? null),
  razorpayPaymentId: z.string().max(200).nullable().optional().transform((v) => v ?? null),
  phonepeMerchantOrderId: z.string().max(200).nullable().optional().transform((v) => v ?? null),
  phonepeTransactionId: z.string().max(200).nullable().optional().transform((v) => v ?? null),
  shippingName: z.string().max(200),
  shippingPhone: z.string().max(40),
  shippingPincode: z.string().max(20),
  shippingState: z.string().max(100),
  shippingAddress: z.string().max(1000),
  courier: z.string().max(100),
  trackingNumber: z.string().max(200),
  trackingUrl: z.string().max(1000),
  createdAt: reqDate,
  deliveredAt: optDate,
});

const orderItemSchema = z.object({
  id: z.string().min(1).max(100),
  orderId: z.string().min(1).max(100),
  variantId: z.string().max(100),
  productId: z.string().max(100),
  quantity: z.number().int().min(1),
  price: z.number().int().min(0),
  name: z.string().max(300),
  size: z.string().max(40),
  color: z.string().max(60),
  image: z.string().max(2000),
  gstRate: z.number().int().min(0).max(100),
  hsnCode: z.string().max(40),
});

const orderEventSchema = z.object({
  id: z.string().min(1).max(100),
  orderId: z.string().min(1).max(100),
  status: z.string().max(40),
  note: z.string().max(1000),
  createdAt: reqDate,
});

const returnRequestSchema = z.object({
  id: z.string().min(1).max(100),
  orderId: z.string().min(1).max(100),
  reason: z.string().max(500),
  details: z.string().max(2000),
  status: z.string().max(40),
  adminNote: z.string().max(2000),
  createdAt: reqDate,
});

const reviewSchema = z.object({
  id: z.string().min(1).max(100),
  productId: z.string().min(1).max(100),
  userId: z.string().min(1).max(100),
  userName: z.string().max(200),
  rating: z.number().int().min(1).max(5),
  comment: z.string().max(5000),
  status: z.string().max(40),
  createdAt: reqDate,
});

const wishlistSchema = z.object({
  id: z.string().min(1).max(100),
  userId: z.string().min(1).max(100),
  productId: z.string().min(1).max(100),
  createdAt: reqDate,
});

const auditLogSchema = z.object({
  id: z.string().min(1).max(100),
  createdAt: reqDate,
  userId: z.string().max(100),
  userEmail: z.string().max(320),
  action: z.string().max(200),
  target: z.string().max(300),
  details: z.string().max(2000),
  ip: z.string().max(100),
});

export const backupPayloadSchema = z
  .object({
    version: z.literal(BACKUP_VERSION),
    scope: z.enum(["full", "catalog"]),
    exportedAt: z.string().min(4).max(64),
    app: z.string().max(80).optional(),
    counts: z.record(z.string(), z.number().int().min(0)).optional(),
    data: z.object({
      siteSettings: z.array(siteSettingsSchema).max(10).default([]),
      categories: z.array(categorySchema).max(2000).default([]),
      products: z.array(productSchema).max(25000).default([]),
      variants: z.array(variantSchema).max(100000).default([]),
      banners: z.array(bannerSchema).max(1000).default([]),
      coupons: z.array(couponSchema).max(5000).default([]),
      pages: z.array(pageSchema).max(500).default([]),
      users: z.array(userSchema).max(100000).optional(),
      addresses: z.array(addressSchema).max(200000).optional(),
      orders: z.array(orderSchema).max(200000).optional(),
      orderItems: z.array(orderItemSchema).max(500000).optional(),
      orderEvents: z.array(orderEventSchema).max(500000).optional(),
      returnRequests: z.array(returnRequestSchema).max(100000).optional(),
      reviews: z.array(reviewSchema).max(200000).optional(),
      wishlists: z.array(wishlistSchema).max(200000).optional(),
      auditLogs: z.array(auditLogSchema).max(200000).optional(),
    }),
  })
  .superRefine((val, ctx) => {
    const productIds = new Set(val.data.products.map((p) => p.id));
    for (let i = 0; i < val.data.variants.length; i++) {
      if (!productIds.has(val.data.variants[i].productId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Variant ${val.data.variants[i].id} references missing product ${val.data.variants[i].productId}`,
          path: ["data", "variants", i, "productId"],
        });
        break;
      }
    }

    if (val.scope === "full") {
      const userIds = new Set((val.data.users ?? []).map((u) => u.id));
      const orderIds = new Set((val.data.orders ?? []).map((o) => o.id));

      for (const a of val.data.addresses ?? []) {
        if (!userIds.has(a.userId)) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Address ${a.id} references missing user ${a.userId}` });
          break;
        }
      }
      for (const o of val.data.orders ?? []) {
        if (!userIds.has(o.userId)) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Order ${o.id} references missing user ${o.userId}` });
          break;
        }
      }
      for (const oi of val.data.orderItems ?? []) {
        if (!orderIds.has(oi.orderId)) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, message: `OrderItem ${oi.id} references missing order ${oi.orderId}` });
          break;
        }
      }
      for (const oe of val.data.orderEvents ?? []) {
        if (!orderIds.has(oe.orderId)) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, message: `OrderEvent ${oe.id} references missing order ${oe.orderId}` });
          break;
        }
      }
      for (const rr of val.data.returnRequests ?? []) {
        if (!orderIds.has(rr.orderId)) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, message: `ReturnRequest ${rr.id} references missing order ${rr.orderId}` });
          break;
        }
      }
      for (const rv of val.data.reviews ?? []) {
        if (!productIds.has(rv.productId)) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Review ${rv.id} references missing product ${rv.productId}` });
          break;
        }
      }
    }
  });

export type BackupPayload = z.infer<typeof backupPayloadSchema>;

export async function getDatabaseCounts(db: PrismaClient) {
  const [
    siteSettings,
    categories,
    products,
    variants,
    banners,
    coupons,
    pages,
    users,
    addresses,
    orders,
    orderItems,
    orderEvents,
    returnRequests,
    reviews,
    wishlists,
    auditLogs,
  ] = await Promise.all([
    db.siteSettings.count(),
    db.category.count(),
    db.product.count(),
    db.variant.count(),
    db.banner.count(),
    db.coupon.count(),
    db.page.count(),
    db.user.count(),
    db.address.count(),
    db.order.count(),
    db.orderItem.count(),
    db.orderEvent.count(),
    db.returnRequest.count(),
    db.review.count(),
    db.wishlist.count(),
    db.auditLog.count(),
  ]);

  return {
    siteSettings,
    categories,
    products,
    variants,
    banners,
    coupons,
    pages,
    users,
    addresses,
    orders,
    orderItems,
    orderEvents,
    returnRequests,
    reviews,
    wishlists,
    auditLogs,
  };
}

export async function createBackupPayload(db: PrismaClient, scope: BackupScope) {
  const exportedAt = new Date().toISOString();

  const [siteSettings, categories, products, variants, banners, coupons, pages] = await Promise.all([
    db.siteSettings.findMany(),
    db.category.findMany({ orderBy: { position: "asc" } }),
    db.product.findMany({ orderBy: { createdAt: "asc" } }),
    db.variant.findMany({ orderBy: { id: "asc" } }),
    db.banner.findMany({ orderBy: { position: "asc" } }),
    db.coupon.findMany({ orderBy: { code: "asc" } }),
    db.page.findMany({ orderBy: { slug: "asc" } }),
  ]);

  if (scope === "catalog") {
    const counts = {
      siteSettings: siteSettings.length,
      categories: categories.length,
      products: products.length,
      variants: variants.length,
      banners: banners.length,
      coupons: coupons.length,
      pages: pages.length,
    };
    return {
      version: BACKUP_VERSION,
      scope: "catalog" as const,
      exportedAt,
      app: "AAKAR-WEB",
      counts,
      data: { siteSettings, categories, products, variants, banners, coupons, pages },
    };
  }

  const [users, addresses, orders, orderItems, orderEvents, returnRequests, reviews, wishlists, auditLogs] =
    await Promise.all([
      db.user.findMany({ orderBy: { createdAt: "asc" } }),
      db.address.findMany({ orderBy: { createdAt: "asc" } }),
      db.order.findMany({ orderBy: { createdAt: "asc" } }),
      db.orderItem.findMany({ orderBy: { id: "asc" } }),
      db.orderEvent.findMany({ orderBy: { createdAt: "asc" } }),
      db.returnRequest.findMany({ orderBy: { createdAt: "asc" } }),
      db.review.findMany({ orderBy: { createdAt: "asc" } }),
      db.wishlist.findMany({ orderBy: { createdAt: "asc" } }),
      db.auditLog.findMany({ orderBy: { createdAt: "desc" }, take: 5000 }),
    ]);

  const counts = {
    siteSettings: siteSettings.length,
    categories: categories.length,
    products: products.length,
    variants: variants.length,
    banners: banners.length,
    coupons: coupons.length,
    pages: pages.length,
    users: users.length,
    addresses: addresses.length,
    orders: orders.length,
    orderItems: orderItems.length,
    orderEvents: orderEvents.length,
    returnRequests: returnRequests.length,
    reviews: reviews.length,
    wishlists: wishlists.length,
    auditLogs: auditLogs.length,
  };

  return {
    version: BACKUP_VERSION,
    scope: "full" as const,
    exportedAt,
    app: "AAKAR-WEB",
    counts,
    data: {
      siteSettings,
      categories,
      products,
      variants,
      banners,
      coupons,
      pages,
      users,
      addresses,
      orders,
      orderItems,
      orderEvents,
      returnRequests,
      reviews,
      wishlists,
      auditLogs,
    },
  };
}

async function batchInsert<T>(items: T[], insertFn: (chunk: T[]) => Promise<unknown>, chunkSize = 500) {
  for (let i = 0; i < items.length; i += chunkSize) {
    await insertFn(items.slice(i, i + chunkSize));
  }
}

async function batchUpsert<T extends { id: string }>(
  items: T[],
  findExistingIds: (ids: string[]) => Promise<Array<{ id: string }>>,
  createManyFn: (chunk: T[]) => Promise<unknown>,
  updateOneFn: (id: string, data: Omit<T, "id">) => Promise<unknown>
) {
  if (!items.length) return;
  const existing = new Set((await findExistingIds(items.map((x) => x.id))).map((x) => x.id));
  const toCreate = items.filter((x) => !existing.has(x.id));
  const toUpdate = items.filter((x) => existing.has(x.id));
  if (toCreate.length) await batchInsert(toCreate, createManyFn);
  for (let i = 0; i < toUpdate.length; i += 25) {
    await Promise.all(
      toUpdate.slice(i, i + 25).map((row) => {
        const { id, ...rest } = row;
        return updateOneFn(id, rest);
      })
    );
  }
}

export async function restoreBackupPayload(
  db: PrismaClient,
  payload: BackupPayload,
  requestedMode: RestoreMode
): Promise<{ scope: BackupScope; mode: RestoreMode; restored: Record<string, number> }> {
  // Catalog-only backups must always merge via upsert so existing Orders/Reviews never fail Product FK constraints.
  const effectiveMode: RestoreMode = payload.scope === "catalog" ? "merge" : requestedMode;
  const d = payload.data;

  const restored = await db.$transaction(
    async (tx: Prisma.TransactionClient): Promise<Record<string, number>> => {
      if (effectiveMode === "replace" && payload.scope === "full") {
        // Delete in strict child-to-parent foreign-key order
        await tx.returnRequest.deleteMany();
        await tx.orderEvent.deleteMany();
        await tx.orderItem.deleteMany();
        await tx.review.deleteMany();
        await tx.wishlist.deleteMany();
        await tx.address.deleteMany();
        await tx.variant.deleteMany();
        await tx.order.deleteMany();
        await tx.product.deleteMany();
        await tx.category.deleteMany();
        await tx.coupon.deleteMany();
        await tx.banner.deleteMany();
        await tx.page.deleteMany();
        await tx.siteSettings.deleteMany();
        await tx.passwordReset.deleteMany();
        await tx.emailVerification.deleteMany();
        await tx.auditLog.deleteMany();
        await tx.user.deleteMany();

        await batchInsert(d.siteSettings, (chunk) => tx.siteSettings.createMany({ data: chunk }));
        await batchInsert(d.users ?? [], (chunk) => tx.user.createMany({ data: chunk }));
        await batchInsert(d.categories, (chunk) => tx.category.createMany({ data: chunk }));
        await batchInsert(d.products, (chunk) => tx.product.createMany({ data: chunk }));
        await batchInsert(d.variants, (chunk) => tx.variant.createMany({ data: chunk }));
        await batchInsert(d.banners, (chunk) => tx.banner.createMany({ data: chunk }));
        await batchInsert(d.coupons, (chunk) => tx.coupon.createMany({ data: chunk }));
        await batchInsert(d.pages, (chunk) => tx.page.createMany({ data: chunk }));
        await batchInsert(d.addresses ?? [], (chunk) => tx.address.createMany({ data: chunk }));
        await batchInsert(d.orders ?? [], (chunk) => tx.order.createMany({ data: chunk }));
        await batchInsert(d.orderItems ?? [], (chunk) => tx.orderItem.createMany({ data: chunk }));
        await batchInsert(d.orderEvents ?? [], (chunk) => tx.orderEvent.createMany({ data: chunk }));
        await batchInsert(d.returnRequests ?? [], (chunk) => tx.returnRequest.createMany({ data: chunk }));
        await batchInsert(d.reviews ?? [], (chunk) => tx.review.createMany({ data: chunk }));
        await batchInsert(d.wishlists ?? [], (chunk) => tx.wishlist.createMany({ data: chunk }));
        await batchInsert(d.auditLogs ?? [], (chunk) => tx.auditLog.createMany({ data: chunk }));

        // Keep PostgreSQL autoincrement Order.invoiceNo ahead of the highest restored invoice number
        await tx.$executeRaw`SELECT setval(pg_get_serial_sequence('"Order"', 'invoiceNo'), COALESCE((SELECT MAX("invoiceNo") FROM "Order"), 0) + 1, false)`;

        return {
          siteSettings: d.siteSettings.length,
          categories: d.categories.length,
          products: d.products.length,
          variants: d.variants.length,
          banners: d.banners.length,
          coupons: d.coupons.length,
          pages: d.pages.length,
          users: d.users?.length ?? 0,
          addresses: d.addresses?.length ?? 0,
          orders: d.orders?.length ?? 0,
          orderItems: d.orderItems?.length ?? 0,
          orderEvents: d.orderEvents?.length ?? 0,
          returnRequests: d.returnRequests?.length ?? 0,
          reviews: d.reviews?.length ?? 0,
          wishlists: d.wishlists?.length ?? 0,
          auditLogs: d.auditLogs?.length ?? 0,
        };
      }

      // Merge mode: batched createMany for new records + parallel-pipelined updates in parent-to-child FK order
      await batchUpsert(
        d.siteSettings,
        (ids) => tx.siteSettings.findMany({ where: { id: { in: ids } }, select: { id: true } }),
        (chunk) => tx.siteSettings.createMany({ data: chunk }),
        (id, data) => tx.siteSettings.update({ where: { id }, data })
      );
      await batchUpsert(
        d.categories,
        (ids) => tx.category.findMany({ where: { id: { in: ids } }, select: { id: true } }),
        (chunk) => tx.category.createMany({ data: chunk }),
        (id, data) => tx.category.update({ where: { id }, data })
      );
      await batchUpsert(
        d.products,
        (ids) => tx.product.findMany({ where: { id: { in: ids } }, select: { id: true } }),
        (chunk) => tx.product.createMany({ data: chunk }),
        (id, data) => tx.product.update({ where: { id }, data })
      );
      await batchUpsert(
        d.variants,
        (ids) => tx.variant.findMany({ where: { id: { in: ids } }, select: { id: true } }),
        (chunk) => tx.variant.createMany({ data: chunk }),
        (id, data) => tx.variant.update({ where: { id }, data })
      );
      await batchUpsert(
        d.banners,
        (ids) => tx.banner.findMany({ where: { id: { in: ids } }, select: { id: true } }),
        (chunk) => tx.banner.createMany({ data: chunk }),
        (id, data) => tx.banner.update({ where: { id }, data })
      );
      await batchUpsert(
        d.coupons,
        (ids) => tx.coupon.findMany({ where: { id: { in: ids } }, select: { id: true } }),
        (chunk) => tx.coupon.createMany({ data: chunk }),
        (id, data) => tx.coupon.update({ where: { id }, data })
      );
      await batchUpsert(
        d.pages,
        (ids) => tx.page.findMany({ where: { id: { in: ids } }, select: { id: true } }),
        (chunk) => tx.page.createMany({ data: chunk }),
        (id, data) => tx.page.update({ where: { id }, data })
      );

      const mergeCounts: Record<string, number> = {
        siteSettings: d.siteSettings.length,
        categories: d.categories.length,
        products: d.products.length,
        variants: d.variants.length,
        banners: d.banners.length,
        coupons: d.coupons.length,
        pages: d.pages.length,
      };

      if (payload.scope === "full") {
        await batchUpsert(
          d.users ?? [],
          (ids) => tx.user.findMany({ where: { id: { in: ids } }, select: { id: true } }),
          (chunk) => tx.user.createMany({ data: chunk }),
          (id, data) => tx.user.update({ where: { id }, data })
        );
        await batchUpsert(
          d.addresses ?? [],
          (ids) => tx.address.findMany({ where: { id: { in: ids } }, select: { id: true } }),
          (chunk) => tx.address.createMany({ data: chunk }),
          (id, data) => tx.address.update({ where: { id }, data })
        );
        await batchUpsert(
          d.orders ?? [],
          (ids) => tx.order.findMany({ where: { id: { in: ids } }, select: { id: true } }),
          (chunk) => tx.order.createMany({ data: chunk }),
          (id, data) => tx.order.update({ where: { id }, data })
        );
        await batchUpsert(
          d.orderItems ?? [],
          (ids) => tx.orderItem.findMany({ where: { id: { in: ids } }, select: { id: true } }),
          (chunk) => tx.orderItem.createMany({ data: chunk }),
          (id, data) => tx.orderItem.update({ where: { id }, data })
        );
        await batchUpsert(
          d.orderEvents ?? [],
          (ids) => tx.orderEvent.findMany({ where: { id: { in: ids } }, select: { id: true } }),
          (chunk) => tx.orderEvent.createMany({ data: chunk }),
          (id, data) => tx.orderEvent.update({ where: { id }, data })
        );
        await batchUpsert(
          d.returnRequests ?? [],
          (ids) => tx.returnRequest.findMany({ where: { id: { in: ids } }, select: { id: true } }),
          (chunk) => tx.returnRequest.createMany({ data: chunk }),
          (id, data) => tx.returnRequest.update({ where: { id }, data })
        );
        await batchUpsert(
          d.reviews ?? [],
          (ids) => tx.review.findMany({ where: { id: { in: ids } }, select: { id: true } }),
          (chunk) => tx.review.createMany({ data: chunk }),
          (id, data) => tx.review.update({ where: { id }, data })
        );
        await batchUpsert(
          d.wishlists ?? [],
          (ids) => tx.wishlist.findMany({ where: { id: { in: ids } }, select: { id: true } }),
          (chunk) => tx.wishlist.createMany({ data: chunk }),
          (id, data) => tx.wishlist.update({ where: { id }, data })
        );
        await batchUpsert(
          d.auditLogs ?? [],
          (ids) => tx.auditLog.findMany({ where: { id: { in: ids } }, select: { id: true } }),
          (chunk) => tx.auditLog.createMany({ data: chunk }),
          (id, data) => tx.auditLog.update({ where: { id }, data })
        );

        await tx.$executeRaw`SELECT setval(pg_get_serial_sequence('"Order"', 'invoiceNo'), COALESCE((SELECT MAX("invoiceNo") FROM "Order"), 0) + 1, false)`;

        mergeCounts.users = d.users?.length ?? 0;
        mergeCounts.addresses = d.addresses?.length ?? 0;
        mergeCounts.orders = d.orders?.length ?? 0;
        mergeCounts.orderItems = d.orderItems?.length ?? 0;
        mergeCounts.orderEvents = d.orderEvents?.length ?? 0;
        mergeCounts.returnRequests = d.returnRequests?.length ?? 0;
        mergeCounts.reviews = d.reviews?.length ?? 0;
        mergeCounts.wishlists = d.wishlists?.length ?? 0;
        mergeCounts.auditLogs = d.auditLogs?.length ?? 0;
      }

      return mergeCounts;
    },
    { timeout: 60000, maxWait: 10000 }
  );

  return { scope: payload.scope, mode: effectiveMode, restored };
}

const gzipAsync = promisify(zlib.gzip);

export type AutomatedBackupSummary = {
  scope: BackupScope;
  trigger: string;
  exportedAt: string;
  checksumSha256: string;
  rawBytes: number;
  compressedBytes: number;
  counts: Record<string, number>;
  storedInRedis: boolean;
  uploadedToWebhook: boolean;
};

// Runs a compressed automated DB snapshot, stores metadata & ring snapshot in Redis,
// optionally pushes to BACKUP_WEBHOOK_URL, and records an AuditLog entry.
export async function runAutomatedBackup(
  scope: BackupScope = "full",
  trigger = "cron"
): Promise<AutomatedBackupSummary> {
  const { prisma: defaultPrisma } = await import("./prisma");
  const payload = await createBackupPayload(defaultPrisma, scope);
  const rawJson = JSON.stringify(payload);
  const rawBytes = Buffer.byteLength(rawJson, "utf8");
  const compressed = await gzipAsync(Buffer.from(rawJson, "utf8"), { level: 6 });
  const checksumSha256 = crypto.createHash("sha256").update(compressed).digest("hex");

  let uploadedToWebhook = false;
  const hook = process.env.BACKUP_WEBHOOK_URL?.trim();
  if (hook) {
    try {
      await withCircuitBreaker(
        "backup-webhook",
        async () => {
          const res = await fetch(hook, {
            method: "POST",
            headers: {
              "Content-Type": "application/gzip",
              "X-Backup-Scope": scope,
              "X-Backup-Checksum-Sha256": checksumSha256,
              "X-Backup-Trigger": trigger,
            },
            body: new Uint8Array(compressed),
            signal: AbortSignal.timeout(25_000),
          });
          if (!res.ok) throw new Error(`Backup webhook HTTP ${res.status}`);
        },
        { failureThreshold: 3, cooldownMs: 60_000 }
      );
      uploadedToWebhook = true;
    } catch (e) {
      logger.error("Automated backup remote upload failed", { error: e });
    }
  }

  let storedInRedis = false;
  if (isRedisConfigured() && compressed.byteLength <= 3 * 1024 * 1024) {
    const meta = {
      scope,
      trigger,
      exportedAt: payload.exportedAt,
      checksumSha256,
      rawBytes,
      compressedBytes: compressed.byteLength,
      counts: payload.counts,
      dataGzipB64: compressed.toString("base64"),
    };
    storedInRedis = await redisSet(`backup:latest:${scope}`, JSON.stringify(meta), 7 * 86400);
  }

  const summary: AutomatedBackupSummary = {
    scope,
    trigger,
    exportedAt: payload.exportedAt,
    checksumSha256,
    rawBytes,
    compressedBytes: compressed.byteLength,
    counts: payload.counts,
    storedInRedis,
    uploadedToWebhook,
  };

  await audit({
    actor: { id: "system", email: "system@cron" },
    action: "automated backup",
    target: scope,
    details: JSON.stringify({
      trigger,
      checksumSha256: checksumSha256.slice(0, 16),
      rawBytes,
      compressedBytes: compressed.byteLength,
      storedInRedis,
      uploadedToWebhook,
      counts: payload.counts,
    }),
  });

  logger.info("automated.backup.completed", summary as unknown as Record<string, unknown>);
  return summary;
}

export async function getAutomatedBackupHistory(limit = 8) {
  const { prisma: defaultPrisma } = await import("./prisma");
  const rows = await defaultPrisma.auditLog.findMany({
    where: { action: "automated backup" },
    orderBy: { createdAt: "desc" },
    take: Math.max(1, Math.min(25, limit)),
    select: { id: true, createdAt: true, target: true, details: true },
  });
  let latestRedisMeta: { exportedAt?: string; checksumSha256?: string; compressedBytes?: number } | null = null;
  if (isRedisConfigured()) {
    const raw = await redisGet("backup:latest:full");
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        latestRedisMeta = {
          exportedAt: parsed.exportedAt,
          checksumSha256: parsed.checksumSha256,
          compressedBytes: parsed.compressedBytes,
        };
      } catch {}
    }
  }
  return {
    history: rows.map((r) => {
      let parsedDetails: Record<string, unknown> = {};
      try {
        parsedDetails = JSON.parse(r.details || "{}");
      } catch {}
      return {
        id: r.id,
        createdAt: r.createdAt.toISOString(),
        scope: r.target,
        ...parsedDetails,
      };
    }),
    latestRedisMeta,
  };
}

