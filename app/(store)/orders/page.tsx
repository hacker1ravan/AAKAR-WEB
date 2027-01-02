import Link from "next/link";
import { redirect } from "next/navigation";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prismaRead } from "@/lib/prisma";
import { inr, fmtDate } from "@/lib/format";
import { ButtonLink } from "@/components/ui/Button";
import EmptyState from "@/components/ui/EmptyState";
import StatusBadge from "@/components/admin/StatusBadge";

export const metadata = { title: "My orders" };
const PAGE_SIZE = 15;

export default async function MyOrders({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const user = (await getServerSession(authOptions))?.user as any;
  if (!user) redirect("/login?next=/orders");

  const sp = await searchParams;
  const requestedPage = Math.max(1, Math.floor(Number(sp.page)) || 1);
  const db = prismaRead();
  const total = await db.order.count({ where: { userId: user.id } });
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(requestedPage, pages);

  const orders = await db.order.findMany({
    where: { userId: user.id },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    skip: (page - 1) * PAGE_SIZE,
    take: PAGE_SIZE,
  });

  return (
    <main className="container-x max-w-3xl py-6 space-y-4">
      <h1 className="font-serif text-3xl font-semibold tracking-tight">My orders{total > 0 ? ` (${total})` : ""}</h1>
      <div className="grid gap-3 sm:grid-cols-2">
        {orders.map((o) => (
          <Link
            key={o.id}
            href={`/orders/${o.id}`}
            className="surface p-4 flex flex-col justify-between gap-2 transition hover:border-[var(--line-strong)] hover:shadow-[var(--shadow-sm)]"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium font-mono text-sm">#{o.id.slice(-8).toUpperCase()}</span>
              <StatusBadge status={o.status} />
            </div>
            <div className="flex items-center justify-between text-sm text-[var(--ink-soft)]">
              <span className="font-medium text-[var(--ink)] tabular-nums">{inr(o.total)}</span>
              <span>{fmtDate(o.createdAt)}</span>
            </div>
          </Link>
        ))}
      </div>
      {!orders.length && (
        <EmptyState
          icon="box"
          title="No orders yet"
          description="Once you place an order, you can track shipping and download invoices right here."
          actionLabel="Explore the shop"
          actionHref="/products"
        />
      )}
      {pages > 1 && (
        <nav className="flex items-center justify-center gap-4 pt-4 text-sm" aria-label="Orders pages">
          {page > 1 ? <ButtonLink href={`/orders?page=${page - 1}`} variant="outline" size="sm">Previous</ButtonLink> : <span className="btn btn-outline btn-sm opacity-40 pointer-events-none">Previous</span>}
          <span className="text-[var(--ink-soft)] tabular-nums">Page {page} of {pages}</span>
          {page < pages ? <ButtonLink href={`/orders?page=${page + 1}`} variant="outline" size="sm">Next</ButtonLink> : <span className="btn btn-outline btn-sm opacity-40 pointer-events-none">Next</span>}
        </nav>
      )}
    </main>
  );
}
