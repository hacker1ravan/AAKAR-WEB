import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { adminRoute, ok, fail } from "@/lib/api";
import { rateLimit, clientIp } from "@/lib/rateLimit";
import { productSchema } from "@/lib/schemas";
import { revalidateCatalog } from "@/lib/catalog";

export const GET = async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  if (!(await rateLimit(`product:${clientIp(req)}`, 120, 600)))
    return fail("Too many requests. Try again shortly.", 429);
  const { id } = await ctx.params;
  const p = await prisma.product.findUnique({ where: { id }, include: { variants: true } });
  if (!p || !p.active) return fail("Not found", 404);
  const cat = await prisma.category.findUnique({ where: { name: p.category }, select: { active: true } });
  if (cat && !cat.active) return fail("Not found", 404);
  return ok(p);
};

export const PUT = adminRoute(async (_, { params, body }) => {
  const { variants, ...data } = body;
  const cat = await prisma.category.findUnique({ where: { name: data.category }, select: { id: true } });
  if (!cat) return fail("Category does not exist", 400);

  const existing = await prisma.product.findUnique({ where: { id: params.id }, select: { id: true } });
  if (!existing) return fail("Not found", 404);

  const keep = variants.filter((v) => v.id).map((v) => v.id!);
  if (keep.length > 0) {
    const ownedCount = await prisma.variant.count({ where: { productId: params.id, id: { in: keep } } });
    if (ownedCount !== new Set(keep).size) {
      return fail("One or more variant IDs do not belong to this product. Please refresh and try again.", 400);
    }
  }

  await prisma.$transaction([
    prisma.variant.deleteMany({ where: { productId: params.id, id: { notIn: keep } } }),
    ...variants
      .filter((v) => v.id)
      .map((v) =>
        prisma.variant.updateMany({
          where: { id: v.id!, productId: params.id },
          data: { size: v.size, color: v.color, stock: v.stock },
        })
      ),
    prisma.product.update({
      where: { id: params.id },
      data: {
        ...data,
        variants: { create: variants.filter((v) => !v.id).map(({ id, ...v }) => v) },
      },
    }),
  ]);
  revalidateCatalog({ products: true, productIds: [params.id] });
  return ok(await prisma.product.findUnique({ where: { id: params.id }, include: { variants: true } }));
}, productSchema);

const patchSchema = z.object({
  price: z.number().int().positive().max(2_000_000_000).optional(),
  comparePrice: z.number().int().min(0).max(2_000_000_000).optional(),
  active: z.boolean().optional(),
  codAvailable: z.boolean().optional(),
});

export const PATCH = adminRoute(async (_, { params, body }) => {
  const cur = await prisma.product.findUnique({ where: { id: params.id } });
  if (!cur) return fail("Not found", 404);
  const price = body.price ?? cur.price;
  const compare = body.comparePrice ?? cur.comparePrice;
  if (compare !== 0 && compare <= price) return fail("MRP must be higher than the selling price");
  const updated = await prisma.product.update({ where: { id: params.id }, data: body });
  revalidateCatalog({ products: true, productIds: [params.id] });
  return ok(updated);
}, patchSchema);

export const DELETE = adminRoute(async (_, { params }) => {
  await prisma.$transaction([
    prisma.review.deleteMany({ where: { productId: params.id } }),
    prisma.wishlist.deleteMany({ where: { productId: params.id } }),
    prisma.variant.deleteMany({ where: { productId: params.id } }),
    prisma.product.delete({ where: { id: params.id } }),
  ]);
  revalidateCatalog({ products: true, productIds: [params.id], reviewProductId: params.id });
  return ok();
});
