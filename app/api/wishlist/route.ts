import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/requireUser";
import { rateLimit } from "@/lib/rateLimit";
import { getCategoriesCached } from "@/lib/catalog";
import { ok, fail } from "@/lib/api";
import { withApiHandler } from "@/lib/apiHandler";

const PAGE_SIZE = 50;

export const GET = withApiHandler(async (req: Request) => {
  const user = await requireUser();
  if (!user) return ok([]);
  if (!(await rateLimit(`wishlist-get:${user.id}`, 120, 600)))
    return fail("Too many requests. Try again shortly.", 429);

  const sp = new URL(req.url).searchParams;
  const pageParam = sp.get("page");

  if (pageParam !== null) {
    const limit = Math.min(100, Math.max(1, Math.floor(Number(sp.get("limit"))) || PAGE_SIZE));
    const total = await prisma.wishlist.count({ where: { userId: user.id } });
    const pages = Math.max(1, Math.ceil(total / limit));
    const page = Math.min(Math.max(1, Math.floor(Number(pageParam)) || 1), pages);
    const rows = await prisma.wishlist.findMany({
      where: { userId: user.id },
      select: { productId: true },
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
    });
    return ok(
      { items: rows.map((r) => r.productId), total, page, pages },
      200,
      { "X-Total-Count": String(total), "X-Page": String(page), "X-Total-Pages": String(pages) }
    );
  }

  const rows = await prisma.wishlist.findMany({
    where: { userId: user.id },
    select: { productId: true },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  return ok(rows.map((r) => r.productId));
}, { timeoutMs: 8_000, routeLabel: "/api/wishlist" });

export const POST = withApiHandler(async (req: Request) => {
  const user = await requireUser();
  if (!user) return fail("Please log in", 401);
  if (!(await rateLimit(`wishlist:${user.id}`, 60, 600)))
    return fail("Too many requests. Try again shortly.", 429);
  const p = z.object({ productId: z.string().min(1) }).safeParse(await req.json().catch(() => null));
  if (!p.success) return fail("Invalid input");
  const { productId } = p.data;

  const deleted = await prisma.wishlist.deleteMany({ where: { userId: user.id, productId } });
  if (deleted.count > 0) return ok({ saved: false });

  const [product, cats] = await Promise.all([
    prisma.product.findUnique({ where: { id: productId }, select: { active: true, category: true } }),
    getCategoriesCached(),
  ]);
  if (!product?.active) return fail("Not found", 404);
  const cat = cats.find((c) => c.name === product.category);
  if (cat && !cat.active) return fail("Not found", 404);

  try {
    await prisma.wishlist.create({ data: { userId: user.id, productId } });
  } catch (e: any) {
    if (e?.code !== "P2002") throw e;
  }
  return ok({ saved: true });
}, { timeoutMs: 8_000, routeLabel: "/api/wishlist" });
