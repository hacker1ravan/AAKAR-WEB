import { prisma } from "@/lib/prisma";
import { adminRoute, ok } from "@/lib/api";
import { productSchema } from "@/lib/schemas";

// Public catalog feed. Bounded so the response can never grow without limit as the catalog does.
// Optional ?limit (1-200, default 100) and ?skip page through it; the response stays a plain array.
export const GET = async (req: Request) => {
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
