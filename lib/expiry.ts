import crypto from "node:crypto";
import { prisma } from "./prisma";
import { setOrderStatus } from "./orders";
import { isRedisConfigured, redisLock } from "./redis";
import { logger } from "./logger";

// Unpaid online orders hold stock. After this long they are cancelled and the stock goes back on sale.
const HOLD_MINUTES = 60;

export async function expireStaleOrders() {
  const old = await prisma.order.findMany({
    where: { status: "pending", paymentMethod: "online", createdAt: { lt: new Date(Date.now() - HOLD_MINUTES * 60_000) } },
    select: { id: true },
    orderBy: { createdAt: "asc" },
    take: 100,
  });
  for (const o of old) {
    try {
      await setOrderStatus(o.id, "cancelled", { note: "Payment not completed", notify: false, onlyFrom: ["pending"] });
    } catch {
      // paid or changed a moment ago: leave it alone
    }
  }
  return old.length;
}

// Housekeeping: old counters, used or expired links, and activity older than a year.
export async function cleanupOldData() {
  const now = new Date();
  await Promise.all([
    prisma.rateLimit.deleteMany({ where: { resetAt: { lt: now } } }),
    prisma.passwordReset.deleteMany({ where: { expiresAt: { lt: now } } }),
    prisma.emailVerification.deleteMany({ where: { expiresAt: { lt: now } } }),
    prisma.auditLog.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - 365 * 86400_000) } } }),
  ]);
}

// Distributed cooldown lease (Redis NX + atomic PostgreSQL RateLimit row fallback) so servers remain 100% stateless.
async function acquireStatelessLease(key: string, ttlSec: number): Promise<boolean> {
  if (isRedisConfigured()) {
    const acquired = await redisLock(`lease:${key}`, crypto.randomUUID(), ttlSec);
    if (acquired !== null) return acquired;
  }

  try {
    const now = new Date();
    const until = new Date(now.getTime() + ttlSec * 1000);
    const dbKey = `lease:${key}`;
    const rows = await prisma.$queryRaw<{ key: string }[]>`
      INSERT INTO "RateLimit" ("key", "count", "resetAt")
      VALUES (${dbKey}, 1, ${until})
      ON CONFLICT ("key") DO UPDATE SET
        "resetAt" = ${until},
        "count" = "RateLimit"."count" + 1
      WHERE "RateLimit"."resetAt" < ${now}
      RETURNING "key"
    `;
    return rows.length === 1;
  } catch {
    return false;
  }
}

// Coordinates stale order expiry across horizontally scaled instances without local memory state.
export async function maybeExpireStaleOrders() {
  try {
    if (!(await acquireStatelessLease("expire-orders", 300))) return;
    await expireStaleOrders();
    if (await acquireStatelessLease("cleanup-data", 6 * 3600)) {
      await cleanupOldData();
    }
  } catch (e) {
    logger.error("expiry failed", { error: e });
  }
}
