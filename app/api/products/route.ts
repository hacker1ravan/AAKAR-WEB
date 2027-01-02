import { prismaRead } from "@/lib/prisma";
import { prisma } from "@/lib/prisma";
import { adminRoute, compressedOk, ok, fail } from "@/lib/api";
import { rateLimit, clientIp } from "@/lib/rateLimit";
import { productSchema } from "@/lib/schemas";
import { getCategoriesCached, revalidateCatalog } from "@/lib/catalog";
import { redisCached } from "@/lib/redis";
import { withApiHandler } from "@/lib/apiHandler";

const DEFAULT_PAGE_SIZE = 24;
const MAX_PAGE_SIZE = 100;

// Public catalog feed, paginated, replica-read balanced, and cached in Redis with Brotli compression.
export const GET = withApiHandler(
  async (req: Request) => {
    if (!(await rateLimit(`products:${clientIp(req)}`, 120, 600)))
      return fail("Too many requests. Try again shortly.", 429);

    const sp = new URL(req.url).searchParams;
    const limit = Math.min(
      MAX_PAGE_SIZE,
      Math.max(1, Math.floor(Number(sp.get("limit"))) || DEFAULT_PAGE_SIZE)
    );
    const rawPage = sp.get("page");
    const rawSkip = sp.get("skip");
    const requestedPage = rawPage !== null ? Math.max(1, Math.floor(Number(rawPage)) || 1) : 1;
    const explicitSkip =
      rawPage === null && rawSkip !== null
        ? Math.min(100_000, Math.max(0, Math.floor(Number(rawSkip)) || 0))
        : null;

    const cacheKey = `api-products:l${limit}:p${requestedPage}:s${explicitSkip ?? "none"}`;
    const result = await redisCached(cacheKey, ["products", "categories"], 60, async () => {
      const db = prismaRead();
      const cats = await getCategoriesCached();
      const inactiveCats = cats.filter((c) => !c.active).map((c) => c.name);
      const where = {
        active: true,
        ...(inactiveCats.length ? { NOT: { category: { in: inactiveCats } } } : {}),
      };

      const total = await db.product.count({ where });
      const pages = Math.max(1, Math.ceil(total / limit));
      const page =
        explicitSkip !== null
          ? Math.min(pages, Math.floor(explicitSkip / limit) + 1)
          : Math.min(requestedPage, pages);
      const skip = explicitSkip !== null ? explicitSkip : (page - 1) * limit;

      const products = await db.product.findMany({
        where,
        include: { variants: true },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: limit,
        skip,
      });
      return { products, total, page, pages, limit };
    });

    return compressedOk(req, result, 200, {
      "X-Total-Count": String(result.total),
      "X-Page": String(result.page),
      "X-Total-Pages": String(result.pages),
      "X-Limit": String(result.limit),
    });
  },
  { timeoutMs: 8_000, routeLabel: "/api/products" }
);

export const POST = adminRoute(async (_, { body }) => {
  const { variants, ...data } = body;
  const cat = await prisma.category.findUnique({ where: { name: data.category }, select: { id: true } });
  if (!cat) return fail("Category does not exist", 400);
  const created = await prisma.product.create({
    data: { ...data, variants: { create: variants.map(({ id, ...v }) => v) } },
    include: { variants: true },
  });
  revalidateCatalog({ products: true, productIds: [created.id] });
  return ok(created, 201);
}, { schema: productSchema, permission: "products:write" });
