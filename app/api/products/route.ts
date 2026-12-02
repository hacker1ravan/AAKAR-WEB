import { prisma } from "@/lib/prisma";
import { adminRoute, ok, fail } from "@/lib/api";
import { rateLimit, clientIp } from "@/lib/rateLimit";
import { productSchema } from "@/lib/schemas";

// Public catalog feed. Bounded so the response can never grow without limit as the catalog does.
// Optional ?limit (1-200, default 100) and ?skip page through it; the response stays a plain array.
// Per-IP rate limited so it cannot be used to scrape the whole catalog in a tight loop. The
// storefront never calls this (its pages read the database directly), so the cap only hits bots.
export const GET = async (req: Request) => {
  if (!(await rateLimit(`products:${clientIp(req)}`, 120, 600)))
    return fail("Too many requests. Try again shortly.", 429);
  const sp = new URL(req.url).searchParams;
  const limit = Math.min(200, Math.max(1, Number(sp.get("limit")) || 100));
  const skip = Math.max(0, Number(sp.get("skip")) || 0);
  return ok(
    await prisma.product.findMany({
      where: { active: true },
      include: { variants: true },
      orderBy: { createdAt: "desc" },
      take: limit,
      skip,
    })
  );
};

export const POST = adminRoute(async (_, { body }) => {
  const { variants, ...data } = body;
  return ok(
    await prisma.product.create({
      data: { ...data, variants: { create: variants.map(({ id, ...v }) => v) } },
      include: { variants: true },
    }),
    201
  );
}, productSchema);
