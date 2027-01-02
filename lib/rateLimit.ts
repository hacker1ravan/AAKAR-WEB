import { prisma } from "./prisma";
import { redisRateLimit } from "./redis";

export function clientIp(req?: { headers?: any }) {
  const h = req?.headers;
  const get = (name: string) => (typeof h?.get === "function" ? h.get(name) : h?.[name]);
  const vercelIp = get("x-vercel-forwarded-for");
  if (vercelIp) return String(vercelIp).split(",")[0].trim();
  const realIp = get("x-real-ip");
  if (realIp) return String(realIp).trim();
  const xff = String(get("x-forwarded-for") ?? "unknown");
  const parts = xff.split(",").map((s) => s.trim()).filter(Boolean);
  return parts[parts.length - 1] || "unknown";
}

// returns true if the request is allowed; uses Redis when configured, falling back to PostgreSQL.
export async function rateLimit(key: string, max: number, windowSec: number) {
  const redisAllowed = await redisRateLimit(key, max, windowSec);
  if (redisAllowed !== null) return redisAllowed;

  try {
    const now = new Date();
    const nextReset = new Date(now.getTime() + windowSec * 1000);
    const rows = await prisma.$queryRaw<{ count: number }[]>`
      INSERT INTO "RateLimit" ("key", "count", "resetAt")
      VALUES (${key}, 1, ${nextReset})
      ON CONFLICT ("key") DO UPDATE SET
        "count" = CASE WHEN "RateLimit"."resetAt" < ${now} THEN 1 ELSE "RateLimit"."count" + 1 END,
        "resetAt" = CASE WHEN "RateLimit"."resetAt" < ${now} THEN ${nextReset} ELSE "RateLimit"."resetAt" END
      RETURNING "count"
    `;
    return (rows[0]?.count ?? 1) <= max;
  } catch (e) {
    console.error("rateLimit", e);
    if (/^(login:|login-ip:|2fa:|register:|forgot:|forgot-email:|reset:|verify:|resend:|pw:|delete:|admin-api:|backup-)/.test(key)) {
      return false;
    }
    return true; // avoid blocking storefront browsing on a transient DB hiccup
  }
}
