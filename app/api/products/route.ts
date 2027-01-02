import { prisma } from "@/lib/prisma";
import { adminRoute, ok, fail } from "@/lib/api";
import { rateLimit, clientIp } from "@/lib/rateLimit";
import { productSchema } from "@/lib/schemas";
import { revalidateCatalog } from "@/lib/catalog";

// Public catalog feed. Bounded so the response can never grow without limit as the catalog does.
// Optional ?limit (1-200, default 100) and ?skip page through it; the response stays a plain array.
// Per-IP rate limited so it cannot be used to scrape the whole catalog in a tight loop. The
// storefront never calls this (its pages read the database directly), so the cap only hits bots.
export const GET = async (req: Request) => {
  if (!(await rateLimit(`products:${clientIp(req)}`, 120, 600)))
    return fail("Too many requests. Try again shortly.", 429);
  const sp = new URL(req.url).searchParams;
  const limit = Math.min(200, Math.max(1, Math.floor(Number(sp.get("limit"))) || 100));
  const skip = Math.min(100_000, Math.max(0, Math.floor(Number(sp.get("skip"))) || 0));
  const inactiveCats = (
    await prisma.category.findMany({ where: { active: false }, select: { name: true } })
  ).map((c) => c.name);
  return ok(
    await prisma.product.findMany({
      where: {
        active: true,
        ...(inactiveCats.length ? { NOT: { category: { in: inactiveCats } } } : {}),
      },
      include: { variants: true },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit,
      skip,
    })
  );
};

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
}, productSchema);
