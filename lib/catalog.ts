import { cache } from "react";
import { unstable_cache, revalidateTag } from "next/cache";
import { prisma } from "./prisma";
import { bumpCacheTags, redisCached } from "./redis";

// Cross-request cached storefront reads (Redis + Next.js data cache + instant tag invalidation)
// so browsing customers hit cache instead of round-tripping PostgreSQL on every view.

const fetchAllCategories = unstable_cache(
  async () => prisma.category.findMany({ orderBy: [{ position: "asc" }, { name: "asc" }] }),
  ["store-categories"],
  { revalidate: 120, tags: ["categories"] }
);

export const getCategoriesCached = cache(() =>
  redisCached("store-categories", ["categories"], 120, fetchAllCategories)
);

const fetchBanners = unstable_cache(
  async () =>
    prisma.banner.findMany({
      where: { active: true },
      orderBy: [{ position: "asc" }, { id: "desc" }],
    }),
  ["store-banners"],
  { revalidate: 60, tags: ["banners"] }
);

export async function getLiveBannersCached(now = new Date()) {
  const banners = await redisCached("store-banners", ["banners"], 60, fetchBanners);
  const nowMs = now.getTime();
  return banners.filter((b) => {
    if (b.startsAt && new Date(b.startsAt).getTime() > nowMs) return false;
    if (b.endsAt && new Date(b.endsAt).getTime() < nowMs) return false;
    return true;
  });
}

const fetchHomeProducts = unstable_cache(
  async () => {
    const cats = await getCategoriesCached();
    const inactiveCats = cats.filter((c) => !c.active).map((c) => c.name);
    return prisma.product.findMany({
      where: {
        active: true,
        ...(inactiveCats.length ? { NOT: { category: { in: inactiveCats } } } : {}),
      },
      include: { variants: { select: { id: true, stock: true } } },
      orderBy: { createdAt: "desc" },
      take: 8,
    });
  },
  ["store-home-products"],
  { revalidate: 60, tags: ["products", "categories"] }
);

export const getHomeProductsCached = cache(() =>
  redisCached("store-home-products", ["products", "categories"], 60, fetchHomeProducts)
);

export const getProductCached = cache((id: string) =>
  redisCached(`store-product:${id}`, ["products", `product:${id}`], 60, () =>
    unstable_cache(
      async () =>
        prisma.product.findUnique({
          where: { id },
          include: { variants: true },
        }),
      ["store-product", id],
      { revalidate: 60, tags: ["products", `product:${id}`] }
    )()
  )
);

export const getRelatedProductsCached = cache((category: string, excludeId: string) =>
  redisCached(`store-related:${category}:${excludeId}`, ["products"], 120, () =>
    unstable_cache(
      async () =>
        prisma.product.findMany({
          where: { active: true, category, NOT: { id: excludeId } },
          include: { variants: { select: { id: true, stock: true } } },
          orderBy: { createdAt: "desc" },
          take: 4,
        }),
      ["store-related-products", category, excludeId],
      { revalidate: 120, tags: ["products"] }
    )()
  )
);

export const getApprovedReviewsCached = cache((productId: string) =>
  redisCached(`store-reviews:${productId}`, ["reviews", `reviews:${productId}`], 120, () =>
    unstable_cache(
      async () =>
        prisma.review.findMany({
          where: { productId, status: "approved" },
          orderBy: { createdAt: "desc" },
          take: 50,
        }),
      ["store-product-reviews", productId],
      { revalidate: 120, tags: ["reviews", `reviews:${productId}`] }
    )()
  )
);

export function revalidateCatalog(opts: {
  products?: boolean;
  productIds?: string[];
  categories?: boolean;
  banners?: boolean;
  reviewProductId?: string;
} = {}) {
  const redisTags: string[] = [];
  try {
    if (opts.products) {
      revalidateTag("products");
      redisTags.push("products");
    }
    if (opts.productIds) {
      for (const id of new Set(opts.productIds)) {
        if (id) {
          revalidateTag(`product:${id}`);
          redisTags.push(`product:${id}`);
        }
      }
    }
    if (opts.categories) {
      revalidateTag("categories");
      redisTags.push("categories");
    }
    if (opts.banners) {
      revalidateTag("banners");
      redisTags.push("banners");
    }
    if (opts.reviewProductId) {
      revalidateTag("reviews");
      revalidateTag(`reviews:${opts.reviewProductId}`);
      redisTags.push("reviews", `reviews:${opts.reviewProductId}`);
    }
  } catch {
    // ignore outside Next.js request/cache context
  }
  if (redisTags.length) void bumpCacheTags(redisTags);
}
