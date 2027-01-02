import Link from "next/link";
import { redirect } from "next/navigation";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { inr, fmtDate } from "@/lib/format";
import { ButtonLink } from "@/components/ui/Button";

export const metadata = { title: "My orders" };
const PAGE_SIZE = 15;

export default async function MyOrders({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const user = (await getServerSession(authOptions))?.user as any;
  if (!user) redirect("/login?next=/orders");

  const sp = await searchParams;
  const requestedPage = Math.max(1, Math.floor(Number(sp.page)) || 1);
  const total = await prisma.order.count({ where: { userId: user.id } });
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(requestedPage, pages);

  const orders = await prisma.order.findMany({
    where: { userId: user.id },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    skip: (page - 1) * PAGE_SIZE,
    take: PAGE_SIZE,
  });

  return (
    <main className="max-w-xl mx-auto p-4 space-y-3">
      <h1 className="font-serif text-3xl font-semibold tracking-tight">My orders</h1>
      {orders.map((o) => (
        <Link key={o.id} href={`/orders/${o.id}`} className="block border rounded p-3">
          <div className="flex justify-between">
            <span>#{o.id.slice(-8).toUpperCase()}</span>
            <span className="capitalize">{o.status}</span>
          </div>
          <div className="text-sm">{inr(o.total)} · {fmtDate(o.createdAt)}</div>
        </Link>
      ))}
      {!orders.length && <p>No orders yet.</p>}
      {pages > 1 && (
        <nav className="flex items-center justify-center gap-4 pt-4 text-sm" aria-label="Orders pages">
          {page > 1 ? <ButtonLink href={`/orders?page=${page - 1}`} variant="outline" size="sm">Previous</ButtonLink> : <span className="btn btn-outline btn-sm opacity-40 pointer-events-none">Previous</span>}
          <span className="text-[var(--ink-soft)]">Page {page} of {pages}</span>
          {page < pages ? <ButtonLink href={`/orders?page=${page + 1}`} variant="outline" size="sm">Next</ButtonLink> : <span className="btn btn-outline btn-sm opacity-40 pointer-events-none">Next</span>}
        </nav>
      )}
    </main>
  );
}
