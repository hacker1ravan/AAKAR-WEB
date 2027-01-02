import { redirect } from "next/navigation";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getCategoriesCached } from "@/lib/catalog";
import ProductCard from "@/components/ProductCard";
import { ButtonLink } from "@/components/ui/Button";
import EmptyState from "@/components/ui/EmptyState";

export const metadata = { title: "Wishlist" };
const PAGE_SIZE = 12;

export default async function Wishlist({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const user = (await getServerSession(authOptions))?.user as any;
  if (!user) redirect("/login?next=/wishlist");

  const sp = await searchParams;
  const requestedPage = Math.max(1, Math.floor(Number(sp.page)) || 1);

  const [total, allCats] = await Promise.all([
    prisma.wishlist.count({ where: { userId: user.id } }),
    getCategoriesCached(),
  ]);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(requestedPage, pages);

  const rows = await prisma.wishlist.findMany({
    where: { userId: user.id },
    orderBy: { createdAt: "desc" },
    skip: (page - 1) * PAGE_SIZE,
    take: PAGE_SIZE,
  });

  const inactiveCats = allCats.filter((c) => !c.active).map((c) => c.name);
  const products = rows.length
    ? await prisma.product.findMany({
        where: {
          id: { in: rows.map((r) => r.productId) },
          active: true,
          ...(inactiveCats.length ? { NOT: { category: { in: inactiveCats } } } : {}),
        },
        include: { variants: { select: { id: true, stock: true } } },
      })
    : [];
  const byId = new Map(products.map((p) => [p.id, p]));
  const list = rows.map((r) => byId.get(r.productId)).filter(Boolean) as typeof products;

  return (
    <main className="container-x py-6 space-y-5">
      <h1 className="font-serif text-3xl font-semibold tracking-tight">My wishlist{total > 0 ? ` (${total})` : ""}</h1>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {list.map((p, idx) => <ProductCard key={p.id} p={p} priority={idx < 4} />)}
      </div>
      {!list.length && (
        <EmptyState
          icon="heart"
          title="Your wishlist is empty"
          description="Tap the heart icon on any product to save pieces you love for later."
          actionLabel="Explore products"
          actionHref="/products"
        />
      )}
      {pages > 1 && (
        <nav className="flex items-center justify-center gap-4 mt-8 text-sm" aria-label="Wishlist pages">
          {page > 1 ? <ButtonLink href={`/wishlist?page=${page - 1}`} variant="outline" size="sm">Previous</ButtonLink> : <span className="btn btn-outline btn-sm opacity-40 pointer-events-none">Previous</span>}
          <span className="text-[var(--ink-soft)] tabular-nums">Page {page} of {pages}</span>
          {page < pages ? <ButtonLink href={`/wishlist?page=${page + 1}`} variant="outline" size="sm">Next</ButtonLink> : <span className="btn btn-outline btn-sm opacity-40 pointer-events-none">Next</span>}
        </nav>
      )}
    </main>
  );
}
