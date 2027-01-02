import { prisma } from "@/lib/prisma";
import { adminRoute, ok, fail } from "@/lib/api";
import { categorySchema } from "@/lib/schemas";
import { revalidateCatalog } from "@/lib/catalog";

export const PUT = adminRoute(async (_, { params, body }) => {
  const old = await prisma.category.findUnique({ where: { id: params.id } });
  if (!old) return fail("Not found", 404);
  const clash = await prisma.category.findFirst({ where: { name: body.name, NOT: { id: old.id } } });
  if (clash) return fail("Category already exists", 409);

  // Renaming a category also renames it on its products
  const [cat] = await prisma.$transaction([
    prisma.category.update({ where: { id: old.id }, data: body }),
    prisma.product.updateMany({ where: { category: old.name }, data: { category: body.name } }),
  ]);
  revalidateCatalog({ categories: true, products: true });
  return ok(cat);
}, { schema: categorySchema, permission: "categories:write" });

export const DELETE = adminRoute(async (req, { params }) => {
  const moveTo = new URL(req.url).searchParams.get("moveTo");
  const res = await prisma.$transaction(async (tx) => {
    const cat = await tx.category.findUnique({ where: { id: params.id } });
    if (!cat) return { status: 404 as const, error: "Not found" };

    const n = await tx.product.count({ where: { category: cat.name } });
    if (!n) {
      await tx.category.delete({ where: { id: cat.id } });
      return { status: 200 as const };
    }

    if (!moveTo) return { status: 409 as const, error: `${n} product(s) use this category. Choose a category to move them to.` };
    const target = await tx.category.findUnique({ where: { name: moveTo } });
    if (!target || target.id === cat.id) return { status: 400 as const, error: "Choose a different, existing category" };

    await tx.product.updateMany({ where: { category: cat.name }, data: { category: target.name } });
    await tx.category.delete({ where: { id: cat.id } });
    return { status: 200 as const };
  });

  if (res.status !== 200) return fail(res.error, res.status);
  revalidateCatalog({ categories: true, products: true });
  return ok();
}, { permission: "categories:write" });
