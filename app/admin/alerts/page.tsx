import Link from "next/link";
import { requireAdminPage } from "@/lib/requireAdmin";
import { getAdminAlertsData } from "@/lib/adminAlerts";
import { fmtDateTime, inr } from "@/lib/format";
import StatusBadge from "@/components/admin/StatusBadge";
import {
  PackOrderButton,
  QuickRestockControl,
  ReviewModerateButtons,
} from "@/components/admin/AlertQuickActions";

export const dynamic = "force-dynamic";

export const metadata = { title: "Daily Alerts" };

export default async function AdminAlertsPage() {
  await requireAdminPage("/admin/alerts", "dashboard:view");
  const {
    settings,
    counts,
    shipQueue,
    returnQueue,
    reviewQueue,
    lowStockVariants,
    cancelledPaidOrders,
    systemNotices,
  } = await getAdminAlertsData();

  const now = Date.now();

  return (
    <div className="p-4 md:p-6 space-y-6 max-w-6xl mx-auto">
      <div className="flex flex-wrap justify-between items-end gap-3">
        <div>
          <p className="eyebrow">Operations</p>
          <h1 className="font-serif text-3xl font-semibold tracking-tight">Daily Alerts</h1>
          <p className="text-sm text-[var(--ink-soft)] mt-1">
            Day-to-day tasks waiting on your action: dispatch, returns, reviews, and restocking.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/admin/backups" className="btn btn-outline btn-sm">Backups &amp; Recovery</Link>
          <Link href="/admin" className="btn btn-outline btn-sm">Dashboard</Link>
        </div>
      </div>

      {/* Top Queue Summary */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <div className="stat-card">
          <p className="stat-label">Total open</p>
          <p className="stat-value">{counts.alerts}</p>
        </div>
        <a href="#ship-queue" className="stat-card hover:border-[var(--ink)] transition-colors">
          <p className="stat-label">To ship</p>
          <p className="stat-value">{counts.toShip}</p>
          <p className="text-xs text-[var(--ink-soft)] mt-1">
            {counts.ordersPaid} paid · {counts.ordersProcessing} packing
          </p>
        </a>
        <a href="#returns-queue" className="stat-card hover:border-[var(--ink)] transition-colors">
          <p className="stat-label">Returns</p>
          <p className="stat-value">{counts.returnsPending}</p>
          <p className="text-xs text-[var(--ink-soft)] mt-1">
            {counts.returnsRequested} new · {counts.returnsReceived} to refund
          </p>
        </a>
        <a href="#reviews-queue" className="stat-card hover:border-[var(--ink)] transition-colors">
          <p className="stat-label">Pending reviews</p>
          <p className="stat-value">{counts.reviewsPending}</p>
          <p className="text-xs text-[var(--ink-soft)] mt-1">Customer moderation</p>
        </a>
        <a href="#stock-queue" className="stat-card hover:border-[var(--ink)] transition-colors">
          <p className="stat-label">Low stock</p>
          <p className="stat-value">{counts.lowStock}</p>
          <p className="text-xs text-[var(--danger)] mt-1">
            {counts.outOfStock} out of stock
          </p>
        </a>
      </div>

      {/* Store Health & Urgent Warnings */}
      {systemNotices.length > 0 && (
        <section className="space-y-2" aria-label="Store health warnings">
          {systemNotices.map((n) => (
            <div
              key={n.title}
              className={`surface p-3.5 flex flex-wrap items-center justify-between gap-3 border-l-4 ${
                n.tone === "danger" ? "border-l-[var(--danger)]" : "border-l-[var(--warn)]"
              }`}
            >
              <div>
                <p className={`text-sm font-semibold ${n.tone === "danger" ? "text-[var(--danger)]" : "text-[var(--warn)]"}`}>
                  {n.title}
                </p>
                <p className="text-xs text-[var(--ink-soft)]">{n.detail}</p>
              </div>
              {n.href.startsWith("#") ? (
                <a href={n.href} className="btn btn-outline btn-sm">{n.actionLabel}</a>
              ) : (
                <Link href={n.href} className="btn btn-outline btn-sm">{n.actionLabel}</Link>
              )}
            </div>
          ))}
        </section>
      )}

      {counts.alerts === 0 && systemNotices.length === 0 && (
        <section className="surface p-6 text-center space-y-2">
          <p className="font-serif text-xl font-semibold text-[var(--ok)]">All caught up for today</p>
          <p className="text-sm text-[var(--ink-soft)]">
            No pending shipments, return approvals, unmoderated reviews, or low-stock variants right now.
          </p>
        </section>
      )}

      {/* 1. Orders to Pack & Ship */}
      <section id="ship-queue" className="surface p-4 md:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-serif text-lg font-semibold">
              Orders to pack &amp; ship <span className="text-sm font-sans text-[var(--muted)] font-normal">({counts.toShip})</span>
            </h2>
            <p className="text-xs text-[var(--ink-soft)]">Oldest orders shown first. Print labels or mark packing, then enter tracking in Orders.</p>
          </div>
          <Link href="/admin/orders" className="btn btn-link btn-sm">Open Orders</Link>
        </div>
        {shipQueue.length > 0 ? (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Order</th>
                  <th>Customer</th>
                  <th>Items / Total</th>
                  <th>Status</th>
                  <th>Placed</th>
                  <th>Quick Actions</th>
                </tr>
              </thead>
              <tbody>
                {shipQueue.map((o) => {
                  const ageHrs = Math.floor((now - o.createdAt.getTime()) / 3600_000);
                  const overdue = ageHrs >= 48;
                  return (
                    <tr key={o.id}>
                      <td>
                        <div className="font-medium">#{o.id.slice(-8).toUpperCase()}</div>
                        <div className="text-xs text-[var(--ink-soft)]">{settings.invoicePrefix}{o.invoiceNo}</div>
                      </td>
                      <td>
                        <div className="font-medium">{o.shippingName || o.user.name || o.user.email}</div>
                        <div className="text-xs text-[var(--ink-soft)]">
                          {o.shippingPhone} · {o.shippingState} {o.shippingPincode}
                        </div>
                      </td>
                      <td>
                        <div className="font-medium">{inr(o.total)}</div>
                        <div className="text-xs text-[var(--ink-soft)]">
                          {o._count.items} item{o._count.items === 1 ? "" : "s"} · {o.paymentMethod === "cod" ? "COD" : "Online"}
                        </div>
                      </td>
                      <td>
                        <StatusBadge status={o.status} />
                        {overdue && (
                          <div className="text-[11px] font-medium text-[var(--danger)] mt-1">
                            Waiting {Math.floor(ageHrs / 24)}d+
                          </div>
                        )}
                      </td>
                      <td className="text-xs text-[var(--ink-soft)] whitespace-nowrap">{fmtDateTime(o.createdAt)}</td>
                      <td>
                        <div className="flex flex-wrap items-center gap-2">
                          {o.status === "paid" && <PackOrderButton orderId={o.id} />}
                          <a
                            href={`/admin/orders/${o.id}/label`}
                            target="_blank"
                            rel="noreferrer"
                            className="btn btn-outline btn-sm"
                          >
                            Label
                          </a>
                          <Link href="/admin/orders" className="btn btn-link btn-sm">Add tracking</Link>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-[var(--ink-soft)]">No paid or packing orders waiting for dispatch.</p>
        )}
      </section>

      {/* 2. Returns Action Queue */}
      <section id="returns-queue" className="surface p-4 md:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-serif text-lg font-semibold">
              Open returns <span className="text-sm font-sans text-[var(--muted)] font-normal">({counts.returnsPending} needing action · {counts.returnsApproved} awaiting parcel)</span>
            </h2>
            <p className="text-xs text-[var(--ink-soft)]">Approve or reject new requests, confirm parcel receipt, or issue refunds.</p>
          </div>
          <Link href="/admin/returns" className="btn btn-link btn-sm">Manage Returns</Link>
        </div>
        {returnQueue.length > 0 ? (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Order</th>
                  <th>Customer</th>
                  <th>Reason</th>
                  <th>Refund Amount</th>
                  <th>Status</th>
                  <th>Next Step</th>
                </tr>
              </thead>
              <tbody>
                {returnQueue.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <div className="font-medium">#{r.orderId.slice(-8).toUpperCase()}</div>
                      <div className="text-xs text-[var(--ink-soft)]">{settings.invoicePrefix}{r.order.invoiceNo}</div>
                    </td>
                    <td>
                      <div className="font-medium">{r.order.shippingName || r.order.user.name || r.order.user.email}</div>
                      <div className="text-xs text-[var(--ink-soft)]">{r.order.shippingPhone || r.order.user.email}</div>
                    </td>
                    <td className="max-w-xs">
                      <div className="font-medium">{r.reason}</div>
                      {r.details && <div className="text-xs text-[var(--ink-soft)] truncate">{r.details}</div>}
                    </td>
                    <td>
                      <div className="font-medium">{inr(r.order.total)}</div>
                      <div className="text-xs text-[var(--ink-soft)]">
                        {r.order.paymentMethod === "cod" ? "COD" : r.order.razorpayPaymentId ? "Razorpay" : r.order.phonepeTransactionId ? "PhonePe" : "Online"}
                      </div>
                    </td>
                    <td><StatusBadge status={r.status} /></td>
                    <td>
                      <Link href="/admin/returns" className="btn btn-outline btn-sm">
                        {r.status === "requested" ? "Review request" : r.status === "received" ? "Check & refund" : "Mark received"}
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-[var(--ink-soft)]">No open return requests.</p>
        )}
      </section>

      {/* 3. Pending Reviews */}
      <section id="reviews-queue" className="surface p-4 md:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-serif text-lg font-semibold">
              Reviews awaiting approval <span className="text-sm font-sans text-[var(--muted)] font-normal">({counts.reviewsPending})</span>
            </h2>
            <p className="text-xs text-[var(--ink-soft)]">Approve authentic customer feedback to display on product pages.</p>
          </div>
          <Link href="/admin/reviews" className="btn btn-link btn-sm">All Reviews</Link>
        </div>
        {reviewQueue.length > 0 ? (
          <div className="divide-y divide-[var(--line)]">
            {reviewQueue.map((rev) => (
              <div key={rev.id} className="py-3 flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1 max-w-2xl">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--ink-soft)]">
                    <span className="font-semibold text-[var(--ink)]">{rev.product.name}</span>
                    <span>·</span>
                    <span>{rev.product.category}</span>
                    <span>·</span>
                    <span className="font-medium text-[var(--ink)]">{"★".repeat(rev.rating)}{"☆".repeat(Math.max(0, 5 - rev.rating))}</span>
                  </div>
                  <p className="text-sm">{rev.comment}</p>
                  <p className="text-xs text-[var(--ink-soft)]">By {rev.userName} · {fmtDateTime(rev.createdAt)}</p>
                </div>
                <ReviewModerateButtons reviewId={rev.id} />
              </div>
            ))}
          </div>
        ) : (
          <p className="text-sm text-[var(--ink-soft)]">No reviews waiting for moderation.</p>
        )}
      </section>

      {/* 4. Low Stock & Out of Stock */}
      <section id="stock-queue" className="surface p-4 md:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-serif text-lg font-semibold">
              Low &amp; out-of-stock variants <span className="text-sm font-sans text-[var(--muted)] font-normal">({settings.lowStockThreshold} or less)</span>
            </h2>
            <p className="text-xs text-[var(--ink-soft)]">Restock right here or open the full Low stock view.</p>
          </div>
          <Link href="/admin/low-stock" className="btn btn-link btn-sm">Open Low Stock</Link>
        </div>
        {lowStockVariants.length > 0 ? (
          <div className="divide-y divide-[var(--line)]">
            {lowStockVariants.map((v) => (
              <div key={v.id} className="py-2.5 flex flex-wrap items-center justify-between gap-3">
                <div className="text-sm">
                  <span className="font-medium">{v.product.name}</span>{" "}
                  <span className="text-[var(--ink-soft)]">
                    · {v.product.category} · {v.color} · {v.size}
                    {!v.product.active ? " (Hidden product)" : ""}
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <span className={`text-xs font-semibold ${v.stock === 0 ? "text-[var(--danger)]" : "text-[var(--warn)]"}`}>
                    {v.stock === 0 ? "Out of stock" : `${v.stock} left`}
                  </span>
                  <QuickRestockControl variantId={v.id} currentStock={v.stock} />
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-sm text-[var(--ink-soft)]">Inventory looks healthy — nothing at or below {settings.lowStockThreshold}.</p>
        )}
      </section>

      {/* 5. Cancelled Paid Orders Watchlist */}
      {cancelledPaidOrders.length > 0 && (
        <section id="refund-check" className="surface p-4 md:p-5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-serif text-lg font-semibold">Cancelled online payments (last 30 days)</h2>
              <p className="text-xs text-[var(--ink-soft)]">
                Informational watchlist: confirm gateway refunds in Razorpay or PhonePe for cancelled prepaid orders.
              </p>
            </div>
            <Link href="/admin/orders" className="btn btn-link btn-sm">View Orders</Link>
          </div>
          <div className="divide-y divide-[var(--line)] text-sm">
            {cancelledPaidOrders.map((o) => (
              <div key={o.id} className="py-2 flex flex-wrap justify-between gap-2">
                <span>
                  <b>#{o.id.slice(-8).toUpperCase()}</b> · {o.shippingName} ·{" "}
                  <span className="font-mono text-xs text-[var(--ink-soft)]">
                    {o.razorpayPaymentId || o.phonepeTransactionId}
                  </span>
                </span>
                <span className="font-medium">{inr(o.total)} · {fmtDateTime(o.createdAt)}</span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
