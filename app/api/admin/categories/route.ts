import { prisma } from "@/lib/prisma";
import { adminRoute, ok, fail } from "@/lib/api";
import { categorySchema } from "@/lib/schemas";
import { revalidateCatalog } from "@/lib/catalog";

const PAGE_SIZE = 25;

export const GET = adminRoute(async (req) => {
  const sp = new URL(req.url).searchParams;
  const fetchAll = sp.get("all") === "1";
  const limit = fetchAll
    ? 200
    : Math.min(100, Math.max(1, Math.floor(Number(sp.get("limit"))) || PAGE_SIZE));

  const total = await prisma.category.count();
  const pages = Math.max(1, Math.ceil(total / limit));
  const page = fetchAll ? 1 : Math.min(Math.max(1, Math.floor(Number(sp.get("page"))) || 1), pages);

  const [cats, counts] = await Promise.all([
    prisma.category.findMany({
      orderBy: [{ position: "asc" }, { name: "asc" }],
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.product.groupBy({ by: ["category"], _count: { _all: true } }),
  ]);
  const n = new Map(counts.map((c) => [c.category, c._count._all]));
  const categories = cats.map((c) => ({ ...c, products: n.get(c.name) ?? 0 }));
  return ok({ categories, total, page, pages });
}, { permission: "products:read" });

export const POST = adminRoute(async (_, { body }) => {
  if (await prisma.category.findUnique({ where: { name: body.name } }))
    return fail("Category already exists", 409);
  const created = await prisma.category.create({ data: body });
  revalidateCatalog({ categories: true, products: true });
  return ok(created, 201);
}, { schema: categorySchema, permission: "categories:write" });
