import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { adminRoute, compressedOk, ok, fail } from "@/lib/api";
import { rateLimit, clientIp } from "@/lib/rateLimit";
import { productSchema } from "@/lib/schemas";
import { getCategoriesCached, getProductCached, revalidateCatalog } from "@/lib/catalog";
import { withApiHandler } from "@/lib/apiHandler";

export const GET = withApiHandler<{ params: Promise<{ id: string }> }>(
  async (req: Request, ctx) => {
    if (!(await rateLimit(`product:${clientIp(req)}`, 120, 600)))
      return fail("Too many requests. Try again shortly.", 429);
    const { id } = await ctx.params;
    const [p, cats] = await Promise.all([getProductCached(id), getCategoriesCached()]);
    if (!p || !p.active) return fail("Not found", 404);
    const cat = cats.find((c) => c.name === p.category);
    if (cat && !cat.active) return fail("Not found", 404);
    return compressedOk(req, p);
  },
  { timeoutMs: 8_000, routeLabel: "/api/products/:id" }
);

export const PUT = adminRoute(async (_, { params, body }) => {
  const { variants, ...data } = body;
  const cat = await prisma.category.findUnique({ where: { name: data.category }, select: { id: true } });
  if (!cat) return fail("Category does not exist", 400);

  const existing = await prisma.product.findUnique({ where: { id: params.id }, select: { id: true } });
  if (!existing) return fail("Not found", 404);

  const existingVars = variants.filter((v) => v.id);
  const keep = existingVars.map((v) => v.id!);
  if (keep.length > 0) {
    const ownedCount = await prisma.variant.count({ where: { productId: params.id, id: { in: keep } } });
    if (ownedCount !== new Set(keep).size) {
      return fail("One or more variant IDs do not belong to this product. Please refresh and try again.", 400);
    }
  }

  await prisma.$transaction(async (tx) => {
    await tx.variant.deleteMany({ where: { productId: params.id, id: { notIn: keep } } });
    if (existingVars.length > 0) {
      const ids = existingVars.map((v) => v.id!);
      const sizes = existingVars.map((v) => v.size);
      const colors = existingVars.map((v) => v.color);
      const stocks = existingVars.map((v) => v.stock);
      await tx.$executeRaw`
        UPDATE "Variant" AS v
        SET "size" = u.size, "color" = u.color, "stock" = u.stock
        FROM UNNEST(${ids}::text[], ${sizes}::text[], ${colors}::text[], ${stocks}::int[]) AS u(id, size, color, stock)
        WHERE v."id" = u.id AND v."productId" = ${params.id}
      `;
    }
    await tx.product.update({
      where: { id: params.id },
      data: {
        ...data,
        variants: { create: variants.filter((v) => !v.id).map(({ id, ...v }) => v) },
      },
    });
  });
  revalidateCatalog({ products: true, productIds: [params.id] });
  return ok(await prisma.product.findUnique({ where: { id: params.id }, include: { variants: true } }));
}, { schema: productSchema, permission: "products:write" });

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
}, { schema: patchSchema, permission: "products:write" });

export const DELETE = adminRoute(async (_, { params }) => {
  await prisma.$transaction([
    prisma.review.deleteMany({ where: { productId: params.id } }),
    prisma.wishlist.deleteMany({ where: { productId: params.id } }),
    prisma.variant.deleteMany({ where: { productId: params.id } }),
    prisma.product.delete({ where: { id: params.id } }),
  ]);
  revalidateCatalog({ products: true, productIds: [params.id], reviewProductId: params.id });
  return ok();
}, { permission: "products:write" });
