import { z } from "zod";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimit } from "@/lib/rateLimit";
import { stripControlChars } from "@/lib/sanitize";
import { ok, fail } from "@/lib/api";
import { withApiHandler } from "@/lib/apiHandler";

const schema = z.object({
  productId: z.string().min(1).max(100),
  rating: z.number().int().min(1).max(5),
  comment: z.string().transform((v) => stripControlChars(v, true)).pipe(z.string().min(3).max(500)),
});

export const POST = withApiHandler(async (req: Request) => {
  const user = (await getServerSession(authOptions))?.user as any;
  if (!user) return fail("Please log in", 401);
  if (!(await rateLimit(`review:${user.id}`, 10, 3600))) return fail("Too many reviews. Try later.", 429);

  const p = schema.safeParse(await req.json().catch(() => null));
  if (!p.success) return fail("Write at least a few words and pick a rating");

  // only customers who received this product can review it
  const [variants, prod, u] = await Promise.all([
    prisma.variant.findMany({ where: { productId: p.data.productId }, select: { id: true } }),
    prisma.product.findUnique({ where: { id: p.data.productId }, select: { id: true } }),
    prisma.user.findUnique({ where: { id: user.id }, select: { name: true } }),
  ]);
  if (!prod) return fail("Product not found", 404);

  const bought = await prisma.order.findFirst({
    where: { userId: user.id, status: "delivered", items: { some: { OR: [{ productId: p.data.productId }, { variantId: { in: variants.map((v) => v.id) } }] } } },
    select: { id: true },
  });
  if (!bought) return fail("Only customers who received this product can review it", 403);

  const userName = u?.name?.trim().split(/\s+/)[0] || "Customer";

  const r = await prisma.review.upsert({
    where: { productId_userId: { productId: p.data.productId, userId: user.id } },
    update: { rating: p.data.rating, comment: p.data.comment, userName, status: "pending" },
    create: { productId: p.data.productId, userId: user.id, userName, rating: p.data.rating, comment: p.data.comment },
  });
  return ok(r, 201);
}, { timeoutMs: 10_000, routeLabel: "/api/reviews" });
