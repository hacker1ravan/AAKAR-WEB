import { cache } from "react";
import { unstable_cache, revalidateTag } from "next/cache";
import { prisma } from "./prisma";
import { bumpCacheTags, redisCached } from "./redis";

// Direct uncached read (used by admin settings form so edits always show fresh DB values).
export async function getFreshSettings() {
  const s = await prisma.siteSettings.findUnique({ where: { id: "main" } });
  if (s) return s;
  try {
    return await prisma.siteSettings.create({ data: { id: "main" } });
  } catch {
    // another request created it at the same moment
    return prisma.siteSettings.findUniqueOrThrow({ where: { id: "main" } });
  }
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
