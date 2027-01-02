import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { getSettings } from "@/lib/settings";
import { requireAdminPage } from "@/lib/requireAdmin";
import { fmtDate, inr } from "@/lib/format";
import { PAID_STATUSES } from "@/lib/constants";
import { getAdminQueueCounts } from "@/lib/adminAlerts";
import { BarChart } from "@/components/admin/Charts";
import StatusBadge from "@/components/admin/StatusBadge";

export const dynamic = "force-dynamic";

function pctChange(curr: number, prev: number): string | null {
  if (prev === 0 && curr === 0) return null;
  if (prev === 0) return "+100% vs prev";
  const pct = Math.round(((curr - prev) / prev) * 100);
  return `${pct >= 0 ? "+" : ""}${pct}% vs prev`;
}

export default async function Dashboard() {
  await requireAdminPage("/admin", "dashboard:view");
  const settings = await getSettings();
  const t = settings.lowStockThreshold;

  const now = new Date();
  const startOfToday = new Date(now);
  startOfToday.setUTCHours(0, 0, 0, 0);
  const sevenDaysAgo = new Date(now.getTime() - 7 * 86400_000);
  const fourteenDaysAgo = new Date(now.getTime() - 14 * 86400_000);
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 86400_000);

  const [
    counts,
    allTimePaid,
    todayPaid,
    curr7Paid,
    prev7Paid,
    curr30Paid,
    statusGroups,
    recentPaidOrders,
    recentDailyOrders,
    lowStockVariants,
    customerCount,
    activeProductCount,
    approvedReviewCount,
    activeCouponCount,
  ] = await Promise.all([
    getAdminQueueCounts(t),
    prisma.order.aggregate({ _sum: { total: true }, _count: { _all: true }, where: { status: { in: PAID_STATUSES } } }),
    prisma.order.aggregate({ _sum: { total: true }, _count: { _all: true }, where: { status: { in: PAID_STATUSES }, createdAt: { gte: startOfToday } } }),
    prisma.order.aggregate({ _sum: { total: true }, _count: { _all: true }, where: { status: { in: PAID_STATUSES }, createdAt: { gte: sevenDaysAgo } } }),
    prisma.order.aggregate({ _sum: { total: true }, _count: { _all: true }, where: { status: { in: PAID_STATUSES }, createdAt: { gte: fourteenDaysAgo, lt: sevenDaysAgo } } }),
    prisma.order.aggregate({ _sum: { total: true }, _count: { _all: true }, where: { status: { in: PAID_STATUSES }, createdAt: { gte: thirtyDaysAgo } } }),
    prisma.order.groupBy({ by: ["status"], _count: { _all: true } }),
    prisma.order.findMany({
      where: { status: { in: PAID_STATUSES } },
      orderBy: { createdAt: "desc" },
      take: 8,
      select: {
        id: true,
        invoiceNo: true,
        status: true,
        paymentMethod: true,
        total: true,
        shippingName: true,
        createdAt: true,
        user: { select: { name: true, email: true } },
      },
    }),
    prisma.order.findMany({
      where: { status: { in: PAID_STATUSES }, createdAt: { gte: sevenDaysAgo } },
      select: { total: true, createdAt: true },
    }),
    prisma.variant.findMany({
      where: { stock: { lte: t } },
      include: { product: { select: { name: true, category: true } } },
      orderBy: { stock: "asc" },
      take: 12,
    }),
    prisma.user.count({ where: { role: "customer" } }),
    prisma.product.count({ where: { active: true } }),
    prisma.review.count({ where: { status: "approved" } }),
    prisma.coupon.count({ where: { active: true } }),
  ]);

  const byStatus = new Map(statusGroups.map((s) => [s.status, s._count._all]));

  // Build 7-day trend points
  const dailyMap = new Map<string, { label: string; total: number; count: number }>();
  for (let i = 6; i >= 0; i--) {
    const d = new Date(now.getTime() - i * 86400_000);
    const key = d.toISOString().slice(0, 10);
    dailyMap.set(key, { label: d.toLocaleDateString("en-IN", { day: "numeric", month: "short" }), total: 0, count: 0 });
  }
  for (const o of recentDailyOrders) {
    const key = o.createdAt.toISOString().slice(0, 10);
    const bucket = dailyMap.get(key);
    if (bucket) {
      bucket.total += o.total;
      bucket.count++;
    }
  }
  const sevenDayPoints = [...dailyMap.values()].map((d) => ({
    label: d.label,
    value: d.total,
    sub: `${d.count} order${d.count === 1 ? "" : "s"}`,
  }));

  const rev7 = curr7Paid._sum.total ?? 0;
  const revPrev7 = prev7Paid._sum.total ?? 0;
  const delta7 = pctChange(rev7, revPrev7);
  const countToday = todayPaid._count._all;
  const count7 = curr7Paid._count._all;
  const count30 = curr30Paid._count._all;
  const countAll = allTimePaid._count._all;
  const aov30 = count30 ? Math.round((curr30Paid._sum.total ?? 0) / count30) : 0;

  return (
    <div className="p-4 md:p-6 space-y-6 max-w-6xl mx-auto">
      <div className="flex flex-wrap justify-between items-end gap-3">
        <div>
          <p className="eyebrow">Overview</p>
          <h1 className="font-serif text-3xl font-semibold tracking-tight">Dashboard</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/admin/alerts" className="btn btn-outline btn-sm">
            Daily Alerts {counts.alerts > 0 ? `(${counts.alerts})` : ""}
          </Link>
          <Link href="/admin/sales" className="btn btn-outline btn-sm">Full sales analytics</Link>
          <Link href="/admin/backups" className="btn btn-outline btn-sm">Backups</Link>
        </div>
      </div>

      {/* Urgent Maintenance or Daily Tasks Banner */}
      {settings.maintenanceMode && (
        <div className="surface p-3.5 border-l-4 border-l-[var(--danger)] flex flex-wrap justify-between items-center gap-3">
          <div>
            <p className="text-sm font-semibold text-[var(--danger)]">Store maintenance mode is active</p>
            <p className="text-xs text-[var(--ink-soft)]">Shoppers cannot browse or check out until you turn it off.</p>
          </div>
          <Link href="/admin/settings" className="btn btn-danger btn-sm">Manage Settings</Link>
        </div>
      )}

      {counts.alerts > 0 && (
        <div className="surface p-4 flex flex-wrap justify-between items-center gap-3 border-l-4 border-l-[var(--warn)]">
          <div className="space-y-0.5">
            <p className="text-sm font-semibold">
              {counts.alerts} day-to-day task{counts.alerts === 1 ? "" : "s"} waiting for review
            </p>
            <p className="text-xs text-[var(--ink-soft)]">
              {counts.toShip} order{counts.toShip === 1 ? "" : "s"} to ship
              {counts.overdueShip > 0 ? ` (${counts.overdueShip} overdue >48h)` : ""} · {counts.returnsPending} return
              {counts.returnsPending === 1 ? "" : "s"} · {counts.reviewsPending} review
              {counts.reviewsPending === 1 ? "" : "s"} · {counts.lowStock} low stock
            </p>
          </div>
          <Link href="/admin/alerts" className="btn btn-dark btn-sm">Open Daily Alerts</Link>
        </div>
      )}

      {/* Revenue & Growth KPIs */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="stat-card">
          <p className="stat-label">Today</p>
          <p className="stat-value">{inr(todayPaid._sum.total ?? 0)}</p>
          <p className="text-xs text-[var(--ink-soft)] mt-1">{countToday} paid order{countToday === 1 ? "" : "s"}</p>
        </div>
        <div className="stat-card">
          <p className="stat-label">Last 7 days</p>
          <p className="stat-value">{inr(rev7)}</p>
          <p className="text-xs text-[var(--ink-soft)] mt-1">
            {count7} orders {delta7 ? `· ${delta7}` : ""}
          </p>
        </div>
        <div className="stat-card">
          <p className="stat-label">Last 30 days</p>
          <p className="stat-value">{inr(curr30Paid._sum.total ?? 0)}</p>
          <p className="text-xs text-[var(--ink-soft)] mt-1">
            {count30} orders · Avg {inr(aov30)}
          </p>
        </div>
        <div className="stat-card">
          <p className="stat-label">All-time revenue</p>
          <p className="stat-value">{inr(allTimePaid._sum.total ?? 0)}</p>
          <p className="text-xs text-[var(--ink-soft)] mt-1">{countAll} lifetime paid orders</p>
        </div>
      </div>

      {/* Order Pipeline & Store Health */}
      <div className="grid md:grid-cols-2 gap-4">
        <section className="surface p-4 md:p-5 space-y-3">
          <div className="flex justify-between items-center">
            <h2 className="font-serif text-lg font-semibold">Order pipeline</h2>
            <Link href="/admin/orders" className="btn btn-link btn-sm">All orders</Link>
          </div>
          <div className="grid grid-cols-3 gap-2 text-sm">
            {(["paid", "processing", "shipped", "delivered", "pending", "cancelled"] as const).map((st) => (
              <div key={st} className="rounded-[var(--radius-sm)] border border-[var(--line)] p-2.5">
                <div className="flex items-center justify-between gap-1">
                  <StatusBadge status={st} />
                </div>
                <p className="font-serif text-xl font-semibold mt-1.5">{byStatus.get(st) ?? 0}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="surface p-4 md:p-5 space-y-3">
          <div className="flex justify-between items-center">
            <h2 className="font-serif text-lg font-semibold">Last 7 days revenue</h2>
            <Link href="/admin/sales" className="btn btn-link btn-sm">Detailed charts</Link>
          </div>
          <BarChart data={sevenDayPoints} format={inr} />
        </section>
      </div>

      {/* Store Footprint Strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="stat-card">
          <p className="stat-label">Customers</p>
          <p className="stat-value">{customerCount}</p>
        </div>
        <div className="stat-card">
          <p className="stat-label">Live products</p>
          <p className="stat-value">{activeProductCount}</p>
        </div>
        <div className="stat-card">
          <p className="stat-label">Approved reviews</p>
          <p className="stat-value">{approvedReviewCount}</p>
        </div>
        <div className="stat-card">
          <p className="stat-label">Active coupons</p>
          <p className="stat-value">{activeCouponCount}</p>
        </div>
      </div>

      {/* Recent Paid Orders + Low Stock Watchlist */}
      <div className="grid md:grid-cols-2 gap-4">
        <section className="surface p-4 md:p-5">
          <div className="flex flex-wrap justify-between items-center gap-2 mb-3">
            <h2 className="font-serif text-lg font-semibold">Recent paid orders</h2>
            <Link href="/admin/orders" className="btn btn-link btn-sm">Manage all</Link>
          </div>
          <div className="divide-y divide-[var(--line)]">
            {recentPaidOrders.map((o) => (
              <div key={o.id} className="py-2 flex flex-wrap justify-between items-center gap-2 text-sm">
                <div>
                  <p className="font-medium">
                    #{o.id.slice(-8).toUpperCase()} · {o.shippingName || o.user.name || o.user.email}
                  </p>
                  <p className="text-xs text-[var(--ink-soft)]">
                    {fmtDate(o.createdAt)} · {o.paymentMethod === "cod" ? "COD" : "Online"}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <StatusBadge status={o.status} />
                  <b>{inr(o.total)}</b>
                </div>
              </div>
            ))}
          </div>
          {!recentPaidOrders.length && <p className="text-sm text-[var(--ink-soft)]">No paid orders yet.</p>}
        </section>

        <section className="surface p-4 md:p-5">
          <div className="flex flex-wrap justify-between items-center gap-2 mb-3">
            <h2 className="font-serif text-lg font-semibold">
              Low stock <span className="text-[var(--muted)] font-sans text-sm font-normal">({t} or less)</span>
            </h2>
            <Link href="/admin/low-stock" className="btn btn-link btn-sm">See all</Link>
          </div>
          <div className="divide-y divide-[var(--line)]">
            {lowStockVariants.map((v) => (
              <p key={v.id} className="text-sm py-1.5 flex flex-wrap justify-between gap-2">
                <span className="text-[var(--ink-soft)]">
                  {v.product.category} · {v.product.name} · {v.color} · {v.size}
                </span>
                <b className={v.stock === 0 ? "text-[var(--danger)]" : "text-[var(--ink)]"}>
                  {v.stock === 0 ? "Out of stock" : v.stock}
                </b>
              </p>
            ))}
          </div>
          {!lowStockVariants.length && <p className="text-sm text-[var(--ink-soft)]">All good — nothing running low.</p>}
        </section>
      </div>
    </div>
  );
}
