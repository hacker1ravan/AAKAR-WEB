import { cache } from "react";
import { unstable_cache, revalidateTag } from "next/cache";
import { prisma } from "./prisma";

// Cross-request cached storefront reads (short TTL + instant tag invalidation on admin/order writes)
// so browsing customers hit memory/data cache instead of round-tripping PostgreSQL on every view.

const fetchAllCategories = unstable_cache(
  async () => prisma.category.findMany({ orderBy: [{ position: "asc" }, { name: "asc" }] }),
  ["store-categories"],
  { revalidate: 120, tags: ["categories"] }
);

export const getCategoriesCached = cache(fetchAllCategories);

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
  const banners = await fetchBanners();
  const nowMs = now.getTime();
  return banners.filter((b) => {
    if (b.startsAt && new Date(b.startsAt).getTime() > nowMs) return false;
    if (b.endsAt && new Date(b.endsAt).getTime() < nowMs) return false;
    return true;
  });
}

const fetchHomeProducts = unstable_cache(
  async () => {
    const inactiveCats = (
      await prisma.category.findMany({ where: { active: false }, select: { name: true } })
    ).map((c) => c.name);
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

export const getHomeProductsCached = cache(fetchHomeProducts);

export const getProductCached = cache((id: string) =>
  unstable_cache(
    async () =>
      prisma.product.findUnique({
        where: { id },
        include: { variants: true },
      }),
    ["store-product", id],
    { revalidate: 60, tags: ["products", `product:${id}`] }
  )()
);

export const getRelatedProductsCached = cache((category: string, excludeId: string) =>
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
);

export const getApprovedReviewsCached = cache((productId: string) =>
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
);

export function revalidateCatalog(opts: {
  products?: boolean;
  productIds?: string[];
  categories?: boolean;
  banners?: boolean;
  reviewProductId?: string;
} = {}) {
  try {
    if (opts.products) revalidateTag("products");
    if (opts.productIds) {
      for (const id of new Set(opts.productIds)) {
        if (id) revalidateTag(`product:${id}`);
      }
    }
    if (opts.categories) revalidateTag("categories");
    if (opts.banners) revalidateTag("banners");
    if (opts.reviewProductId) {
      revalidateTag("reviews");
      revalidateTag(`reviews:${opts.reviewProductId}`);
    }
  } catch {
    // ignore outside Next.js request/cache context
  }
}
