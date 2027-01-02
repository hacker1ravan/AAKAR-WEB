import { cache } from "react";
import { unstable_cache, revalidateTag } from "next/cache";
import { prisma } from "./prisma";
import { bumpCacheTags, redisCached } from "./redis";

function parseValidHttpUrl(raw?: string | null): string | null {
  const s = (raw ?? "").trim().replace(/\/+$/, "");
  if (!s || !/^https?:\/\//i.test(s)) return null;
  try {
    new URL(s);
    return s;
  } catch {
    return null;
  }
}

export function resolveSiteUrl(raw?: string | null): string {
  const dbUrl = parseValidHttpUrl(raw);
  const envUrl =
    parseValidHttpUrl(process.env.NEXTAUTH_URL) ||
    (process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? parseValidHttpUrl(`https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`)
      : null) ||
    (process.env.VERCEL_URL ? parseValidHttpUrl(`https://${process.env.VERCEL_URL}`) : null);

  const isLocalDefault = !dbUrl || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(dbUrl);
  if (isLocalDefault && envUrl && (process.env.VERCEL === "1" || envUrl.startsWith("https://"))) {
    return envUrl;
  }
  return dbUrl || envUrl || "http://localhost:3000";
}

// Direct uncached read (used by admin settings form so edits always show fresh DB values).
export async function getFreshSettings() {
  let row = await prisma.siteSettings.findUnique({ where: { id: "main" } });
  if (!row) {
    try {
      row = await prisma.siteSettings.create({ data: { id: "main" } });
    } catch {
      // another request created it at the same moment
      row = await prisma.siteSettings.findUniqueOrThrow({ where: { id: "main" } });
    }
  }
  return { ...row, siteUrl: resolveSiteUrl(row.siteUrl) };
}

const fetchCachedSettings = unstable_cache(getFreshSettings, ["site-settings"], {
  revalidate: 120,
  tags: ["settings"],
});

// Cached per-request, in Redis (when configured), and via Next data cache for fast storefront renders.
export const getSettings = cache(() =>
  redisCached("site-settings", ["settings"], 120, fetchCachedSettings)
);

export function revalidateSettings() {
  try {
    revalidateTag("settings");
  } catch {
    // ignore outside Next.js request context
  }
  void bumpCacheTags(["settings"]);
}
