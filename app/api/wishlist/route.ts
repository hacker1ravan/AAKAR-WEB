import { z } from "zod";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimit } from "@/lib/rateLimit";
import { ok, fail } from "@/lib/api";

export async function GET() {
  const user = (await getServerSession(authOptions))?.user as any;
  if (!user) return ok([]);
  const rows = await prisma.wishlist.findMany({ where: { userId: user.id }, select: { productId: true } });
  return ok(rows.map((r) => r.productId));
}

export async function POST(req: Request) {
  const user = (await getServerSession(authOptions))?.user as any;
  if (!user) return fail("Please log in", 401);
  if (!(await rateLimit(`wishlist:${user.id}`, 60, 600)))
    return fail("Too many requests. Try again shortly.", 429);
  const p = z.object({ productId: z.string().min(1) }).safeParse(await req.json().catch(() => null));
  if (!p.success) return fail("Invalid input");
  const { productId } = p.data;

  const deleted = await prisma.wishlist.deleteMany({ where: { userId: user.id, productId } });
  if (deleted.count > 0) return ok({ saved: false });

  const product = await prisma.product.findUnique({ where: { id: productId }, select: { active: true, category: true } });
  if (!product?.active) return fail("Not found", 404);
  const cat = await prisma.category.findUnique({ where: { name: product.category }, select: { active: true } });
  if (cat && !cat.active) return fail("Not found", 404);

  try {
    await prisma.wishlist.create({ data: { userId: user.id, productId } });
  } catch (e: any) {
    if (e?.code !== "P2002") throw e;
  }
  return ok({ saved: true });
}
