import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getCategoriesCached } from "@/lib/catalog";
import ProductCard from "@/components/ProductCard";
import ProductsFilterForm from "@/components/ProductsFilterForm";
import { ButtonLink } from "@/components/ui/Button";

type SP = Record<string, string | undefined>;
const SIZES = ["XS", "S", "M", "L", "XL", "XXL"];
const paise = (x?: string) => {
  const s = x?.trim();
  if (!s) return undefined;
  const n = Number(s);
  if (!Number.isFinite(n) || n < 0) return undefined;
  return Math.min(Math.round(n * 100), 2_000_000_000);
};
const PAGE_SIZE = 12;

export const metadata = { title: "Shop" };

// Link to another page of the same search, keeping every filter
function pageHref(sp: SP, page: number) {
  const q = new URLSearchParams();
  for (const [k, val] of Object.entries(sp)) if (val && k !== "page") q.set(k, val);
  q.set("page", String(page));
  return `/products?${q.toString()}`;
}

export default async function Products({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const min = paise(sp.min);
  const max = paise(sp.max);

  // Products in a switched-off category are not for sale, so keep them out of the listing too.
  const cats = await getCategoriesCached();
  const activeCats = cats.filter((c) => c.active);
  const inactiveCatNames = cats.filter((c) => !c.active).map((c) => c.name);

  const where: Prisma.ProductWhereInput = {
    active: true,
    ...(inactiveCatNames.length ? { NOT: { category: { in: inactiveCatNames } } } : {}),
    ...(sp.q ? { OR: [
      { name: { contains: sp.q, mode: "insensitive" as const } },
      { description: { contains: sp.q, mode: "insensitive" as const } },
    ] } : {}),
    ...(sp.category ? { category: sp.category } : {}),
    ...(min !== undefined || max !== undefined ? { price: { gte: min, lte: max } } : {}),
    ...(sp.sale ? { comparePrice: { gt: 0 } } : {}),
    ...(sp.size || sp.color ? { variants: { some: {
      stock: { gt: 0 },
      ...(sp.size ? { size: sp.size } : {}),
      ...(sp.color ? { color: { equals: sp.color, mode: "insensitive" as const } } : {}),
    } } } : {}),
  };
  const orderBy: Prisma.ProductOrderByWithRelationInput =
    sp.sort === "price_asc" ? { price: "asc" } : sp.sort === "price_desc" ? { price: "desc" } : { createdAt: "desc" };

  const requestedPage = Math.max(1, Math.floor(Number(sp.page)) || 1);
  let total: number;
  let page: number;
  let pages: number;
  let products: Awaited<ReturnType<typeof prisma.product.findMany>>;

  if (requestedPage === 1) {
    const [t, rows] = await Promise.all([
      prisma.product.count({ where }),
      prisma.product.findMany({
        where,
        orderBy: [orderBy, { id: "asc" }],
        include: { variants: { select: { id: true, stock: true } } },
        take: PAGE_SIZE,
      }),
    ]);
    total = t;
    pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    page = 1;
    products = rows;
  } else {
    total = await prisma.product.count({ where });
    pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    page = Math.min(requestedPage, pages);
    products = await prisma.product.findMany({
      where,
      orderBy: [orderBy, { id: "asc" }],
      include: { variants: { select: { id: true, stock: true } } },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
    });
  }

  return (
    <main className="max-w-6xl mx-auto p-4">
      <ProductsFilterForm initial={sp} categories={activeCats} sizes={SIZES} />
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {products.map((p, idx) => <ProductCard key={p.id} p={p} priority={idx < 4} />)}
      </div>
      {!products.length && <p className="text-center py-12">No products found. Try removing a filter.</p>}

      {pages > 1 && (
        <nav className="flex items-center justify-center gap-4 mt-8 text-sm" aria-label="Pages">
          {page > 1 ? <ButtonLink href={pageHref(sp, page - 1)} variant="outline" size="sm">Previous</ButtonLink> : <span className="btn btn-outline btn-sm opacity-40 pointer-events-none">Previous</span>}
          <span className="text-[var(--ink-soft)]">Page {page} of {pages} ({total} products)</span>
          {page < pages ? <ButtonLink href={pageHref(sp, page + 1)} variant="outline" size="sm">Next</ButtonLink> : <span className="btn btn-outline btn-sm opacity-40 pointer-events-none">Next</span>}
        </nav>
      )}
    </main>
  );
}
