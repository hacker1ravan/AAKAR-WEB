import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requireAdminPage } from "@/lib/requireAdmin";
import { inr } from "@/lib/format";
import { PAID_STATUSES } from "@/lib/constants";
import { BarChart, HBars } from "@/components/admin/Charts";

export const dynamic = "force-dynamic";

const PERIODS = [7, 30, 90] as const;

function deltaText(curr: number, prev: number): string {
  if (prev === 0 && curr === 0) return "No change vs previous period";
  if (prev === 0) return "New vs 0 in previous period";
  const pct = Math.round(((curr - prev) / prev) * 100);
  return `${pct >= 0 ? "+" : ""}${pct}% vs previous period`;
}

export default async function Sales({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  await requireAdminPage("/admin/sales", "analytics:view");
  const sp = await searchParams;
  const days = PERIODS.includes(Number(sp.days) as 7 | 30 | 90) ? Number(sp.days) : 30;
  const now = new Date();
  const since = new Date(now.getTime() - days * 86400_000);
  const prevSince = new Date(since.getTime() - days * 86400_000);

  const [allOrdersInPeriod, prevPaidAgg, items, products, returnsInPeriod, cancelledInPeriod] = await Promise.all([
    prisma.order.findMany({
      where: { createdAt: { gte: since } },
      select: {
        id: true,
        userId: true,
        status: true,
        paymentMethod: true,
        subtotal: true,
        shipping: true,
        discount: true,
        codFee: true,
        couponCode: true,
        total: true,
        shippingState: true,
        createdAt: true,
      },
      orderBy: { createdAt: "asc" },
    }),
    prisma.order.aggregate({
      _sum: { total: true },
      _count: { _all: true },
      where: { status: { in: PAID_STATUSES }, createdAt: { gte: prevSince, lt: since } },
    }),
    prisma.orderItem.findMany({
      where: { order: { status: { in: PAID_STATUSES }, createdAt: { gte: since } } },
      select: { productId: true, name: true, quantity: true, price: true },
    }),
    prisma.product.findMany({ select: { id: true, category: true } }),
    prisma.returnRequest.count({ where: { createdAt: { gte: since } } }),
    prisma.order.count({ where: { status: "cancelled", createdAt: { gte: since } } }),
  ]);

  const orders = allOrdersInPeriod.filter((o) => PAID_STATUSES.includes(o.status));
  const revenue = orders.reduce((s, o) => s + o.total, 0);
  const subtotalSum = orders.reduce((s, o) => s + o.subtotal, 0);
  const shippingSum = orders.reduce((s, o) => s + o.shipping, 0);
  const discountSum = orders.reduce((s, o) => s + o.discount, 0);
  const codFeeSum = orders.reduce((s, o) => s + o.codFee, 0);
  const aov = orders.length ? Math.round(revenue / orders.length) : 0;

  const prevRevenue = prevPaidAgg._sum.total ?? 0;
  const prevCount = prevPaidAgg._count._all ?? 0;
  const prevAov = prevCount ? Math.round(prevRevenue / prevCount) : 0;

  const units = items.reduce((s, i) => s + i.quantity, 0);

  // Payment method mix
  let onlineCount = 0;
  let onlineRevenue = 0;
  let codCount = 0;
  let codRevenue = 0;
  for (const o of orders) {
    if (o.paymentMethod === "cod") {
      codCount++;
      codRevenue += o.total;
    } else {
      onlineCount++;
      onlineRevenue += o.total;
    }
  }
  const onlineSharePct = orders.length ? Math.round((onlineCount / orders.length) * 100) : 0;

  // Repeat buyers in period (checking if buyer had prior paid order before `since` or >=2 orders in period)
  const periodBuyerIds = [...new Set(orders.map((o) => o.userId))];
  const priorBuyers = periodBuyerIds.length
    ? await prisma.order.findMany({
        where: { userId: { in: periodBuyerIds }, status: { in: PAID_STATUSES }, createdAt: { lt: since } },
        select: { userId: true },
        distinct: ["userId"],
      })
    : [];
  const priorBuyerSet = new Set(priorBuyers.map((b) => b.userId));
  const buyerOrderCounts = new Map<string, number>();
  for (const o of orders) buyerOrderCounts.set(o.userId, (buyerOrderCounts.get(o.userId) ?? 0) + 1);
  let repeatBuyerCount = 0;
  for (const uid of periodBuyerIds) {
    if (priorBuyerSet.has(uid) || (buyerOrderCounts.get(uid) ?? 0) > 1) repeatBuyerCount++;
  }
  const repeatSharePct = periodBuyerIds.length ? Math.round((repeatBuyerCount / periodBuyerIds.length) * 100) : 0;

  const totalClosedOrActive = orders.length + cancelledInPeriod;
  const cancelRatePct = totalClosedOrActive ? Math.round((cancelledInPeriod / totalClosedOrActive) * 100) : 0;
  const returnRatePct = orders.length ? Math.round((returnsInPeriod / orders.length) * 100) : 0;

  // Daily series
  const dailyMap = new Map<string, { label: string; total: number; count: number }>();
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(now.getTime() - i * 86400_000);
    const key = d.toISOString().slice(0, 10);
    dailyMap.set(key, {
      label: d.toLocaleDateString("en-IN", { day: "numeric", month: "short" }),
      total: 0,
      count: 0,
    });
  }
  for (const o of orders) {
    const key = o.createdAt.toISOString().slice(0, 10);
    const bucket = dailyMap.get(key);
    if (bucket) {
      bucket.total += o.total;
      bucket.count++;
    }
  }
  const dailyPoints = [...dailyMap.values()].map((d) => ({
    label: d.label,
    value: d.total,
    sub: `${d.count} order${d.count === 1 ? "" : "s"}`,
  }));

  // Product, category, state, and coupon aggregations
  const catOf = new Map(products.map((p) => [p.id, p.category]));
  const byProd = new Map<string, { label: string; value: number; qty: number }>();
  const byCat = new Map<string, number>();
  for (const i of items) {
    const lineTotal = i.price * i.quantity;
    const p = byProd.get(i.name) ?? { label: i.name || "Unknown item", value: 0, qty: 0 };
    p.value += lineTotal;
    p.qty += i.quantity;
    byProd.set(i.name, p);
    const cat = catOf.get(i.productId) ?? "Other";
    byCat.set(cat, (byCat.get(cat) ?? 0) + lineTotal);
  }
  const topProds = [...byProd.values()]
    .sort((a, b) => b.value - a.value)
    .slice(0, 8)
    .map((p) => ({ label: p.label, value: p.value, sub: `${p.qty} sold` }));
  const topCats = [...byCat.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([label, value]) => ({ label, value }));

  const byState = new Map<string, { revenue: number; count: number }>();
  const byCoupon = new Map<string, { uses: number; discount: number; revenue: number }>();
  for (const o of orders) {
    const st = (o.shippingState || "Unspecified").trim() || "Unspecified";
    const se = byState.get(st) ?? { revenue: 0, count: 0 };
    se.revenue += o.total;
    se.count++;
    byState.set(st, se);

    if (o.couponCode) {
      const ce = byCoupon.get(o.couponCode) ?? { uses: 0, discount: 0, revenue: 0 };
      ce.uses++;
      ce.discount += o.discount;
      ce.revenue += o.total;
      byCoupon.set(o.couponCode, ce);
    }
  }
  const topStates = [...byState.entries()]
    .sort((a, b) => b[1].revenue - a[1].revenue)
    .slice(0, 8)
    .map(([label, d]) => ({ label, value: d.revenue, sub: `${d.count} order${d.count === 1 ? "" : "s"}` }));
  const topCoupons = [...byCoupon.entries()].sort((a, b) => b[1].uses - a[1].uses).slice(0, 8);

  return (
    <div className="p-4 md:p-6 space-y-6 max-w-6xl mx-auto">
      <div className="flex flex-wrap justify-between items-end gap-3">
        <div>
          <p className="eyebrow">Analytics</p>
          <h1 className="font-serif text-3xl font-semibold tracking-tight">Sales &amp; Performance</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {PERIODS.map((d) => (
            <Link key={d} href={`/admin/sales?days=${d}`} className="chip" data-active={days === d}>
              {d} days
            </Link>
          ))}
        </div>
      </div>

      {/* Period KPIs */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="stat-card">
          <p className="stat-label">Revenue ({days}d)</p>
          <p className="stat-value">{inr(revenue)}</p>
          <p className="text-xs text-[var(--ink-soft)] mt-1">{deltaText(revenue, prevRevenue)}</p>
        </div>
        <div className="stat-card">
          <p className="stat-label">Paid orders</p>
          <p className="stat-value">{orders.length}</p>
          <p className="text-xs text-[var(--ink-soft)] mt-1">{deltaText(orders.length, prevCount)}</p>
        </div>
        <div className="stat-card">
          <p className="stat-label">Avg order value</p>
          <p className="stat-value">{inr(aov)}</p>
          <p className="text-xs text-[var(--ink-soft)] mt-1">{deltaText(aov, prevAov)}</p>
        </div>
        <div className="stat-card">
          <p className="stat-label">Units sold</p>
          <p className="stat-value">{units}</p>
          <p className="text-xs text-[var(--ink-soft)] mt-1">
            {periodBuyerIds.length} unique buyer{periodBuyerIds.length === 1 ? "" : "s"}
          </p>
        </div>
      </div>

      {/* Customer, Payment & Health Metrics */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="stat-card">
          <p className="stat-label">Payment mix</p>
          <p className="stat-value">{onlineSharePct}% online</p>
          <p className="text-xs text-[var(--ink-soft)] mt-1">
            Online {onlineCount} ({inr(onlineRevenue)}) · COD {codCount} ({inr(codRevenue)})
          </p>
        </div>
        <div className="stat-card">
          <p className="stat-label">Repeat buyers</p>
          <p className="stat-value">{repeatSharePct}%</p>
          <p className="text-xs text-[var(--ink-soft)] mt-1">
            {repeatBuyerCount} of {periodBuyerIds.length} buyers ordered again
          </p>
        </div>
        <div className="stat-card">
          <p className="stat-label">Cancellation rate</p>
          <p className="stat-value">{cancelRatePct}%</p>
          <p className="text-xs text-[var(--ink-soft)] mt-1">{cancelledInPeriod} cancelled orders</p>
        </div>
        <div className="stat-card">
          <p className="stat-label">Return rate</p>
          <p className="stat-value">{returnRatePct}%</p>
          <p className="text-xs text-[var(--ink-soft)] mt-1">{returnsInPeriod} return requests filed</p>
        </div>
      </div>

      {/* Daily Revenue Chart */}
      <section className="surface p-4 md:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-serif text-lg font-semibold">Daily revenue</h2>
          <p className="text-xs text-[var(--ink-soft)]">
            Items {inr(subtotalSum)} + Shipping {inr(shippingSum)}
            {codFeeSum > 0 ? ` + COD fee ${inr(codFeeSum)}` : ""}
            {discountSum > 0 ? ` − Discounts ${inr(discountSum)}` : ""}
          </p>
        </div>
        <BarChart data={dailyPoints} format={inr} />
      </section>

      {/* Top Products & Top Categories */}
      <div className="grid md:grid-cols-2 gap-4">
        <section className="surface p-4 md:p-5 space-y-3">
          <h2 className="font-serif text-lg font-semibold">Top products by revenue</h2>
          <HBars rows={topProds} format={inr} />
        </section>

        <section className="surface p-4 md:p-5 space-y-3">
          <h2 className="font-serif text-lg font-semibold">Top categories</h2>
          <HBars rows={topCats} format={inr} />
        </section>
      </div>

      {/* Top Shipping States & Coupon Usage */}
      <div className="grid md:grid-cols-2 gap-4">
        <section className="surface p-4 md:p-5 space-y-3">
          <h2 className="font-serif text-lg font-semibold">Revenue by state</h2>
          <HBars rows={topStates} format={inr} />
        </section>

        <section className="surface p-4 md:p-5 space-y-3">
          <div className="flex justify-between items-center">
            <h2 className="font-serif text-lg font-semibold">Coupon redemptions</h2>
            <Link href="/admin/coupons" className="btn btn-link btn-sm">Manage coupons</Link>
          </div>
          {topCoupons.length > 0 ? (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Code</th>
                    <th>Uses</th>
                    <th>Discount given</th>
                    <th>Order revenue</th>
                  </tr>
                </thead>
                <tbody>
                  {topCoupons.map(([code, stat]) => (
                    <tr key={code}>
                      <td className="font-mono font-semibold">{code}</td>
                      <td>{stat.uses}</td>
                      <td>{inr(stat.discount)}</td>
                      <td>{inr(stat.revenue)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-sm text-[var(--ink-soft)]">No coupon redemptions in the last {days} days.</p>
          )}
        </section>
      </div>
    </div>
  );
}
