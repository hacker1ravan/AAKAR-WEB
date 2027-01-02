import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { adminRoute, ok } from "@/lib/api";
import { getSettings } from "@/lib/settings";

const PAGE_SIZE = 25;

export const GET = adminRoute(async (req) => {
  const sp = new URL(req.url).searchParams;
  const category = (sp.get("category") ?? "").trim();
  const onlyOut = sp.get("onlyOut") === "1";
  const limit = Math.min(100, Math.max(1, Math.floor(Number(sp.get("limit"))) || PAGE_SIZE));

  const { lowStockThreshold: t } = await getSettings();

  const baseLowWhere: Prisma.ProductWhereInput = { variants: { some: { stock: { lte: t } } } };
  const filteredWhere: Prisma.ProductWhereInput = {
    AND: [
      { variants: { some: { stock: { lte: t } } } },
      ...(onlyOut ? [{ variants: { some: { stock: 0 } } }] : []),
      ...(category ? [{ category }] : []),
    ],
  };

  // Compute category summary counts + total matching products in parallel
  const [allLowSummary, total] = await Promise.all([
    prisma.product.findMany({
      where: baseLowWhere,
      select: { category: true, variants: { where: { stock: 0 }, select: { id: true }, take: 1 } },
    }),
    prisma.product.count({ where: filteredWhere }),
  ]);

  const byCat = new Map<string, { name: string; products: number; out: number }>();
  for (const p of allLowSummary) {
    const entry = byCat.get(p.category) ?? { name: p.category, products: 0, out: 0 };
    entry.products++;
    if (p.variants.length > 0) entry.out++;
    byCat.set(p.category, entry);
  }

  const pages = Math.max(1, Math.ceil(total / limit));
  const page = Math.min(Math.max(1, Math.floor(Number(sp.get("page"))) || 1), pages);

  const products = await prisma.product.findMany({
    where: filteredWhere,
    include: { variants: { orderBy: [{ color: "asc" }, { size: "asc" }] } },
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    skip: (page - 1) * limit,
    take: limit,
  });

  const rows = products
    .map((p) => ({
      id: p.id,
      name: p.name,
      category: p.category,
      image: p.images[0] ?? "",
      price: p.price,
      variants: p.variants,
      totalStock: p.variants.reduce((n, v) => n + v.stock, 0),
      lowCount: p.variants.filter((v) => v.stock > 0 && v.stock <= t).length,
      outCount: p.variants.filter((v) => v.stock === 0).length,
      minStock: p.variants.length ? Math.min(...p.variants.map((v) => v.stock)) : 0,
    }))
    .sort((a, b) => a.minStock - b.minStock); // most urgent first on page

  return ok({
    threshold: t,
    products: rows,
    total,
    page,
    pages,
    totalAll: allLowSummary.length,
    categories: [...byCat.values()].sort((a, b) => a.name.localeCompare(b.name)),
  });
}, { permission: "products:read" });
