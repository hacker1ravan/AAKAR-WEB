import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { requireAdminAny } from "@/lib/requireAdmin";
import { maybeExpireStaleOrders } from "@/lib/expiry";
import { getAdminQueueCounts, type AdminQueueCounts } from "@/lib/adminAlerts";
import { getSettings } from "@/lib/settings";
import AdminNav from "@/components/admin/AdminNav";
import PageTransition from "@/components/PageTransition";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: { default: "Admin", template: "%s | Admin" },
  robots: { index: false, follow: false, nocache: true },
};

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  // second check behind the middleware: only an authenticated staff member sees any admin page
  const session = await requireAdminAny();
  if (!session) redirect("/login?next=/admin");
  const user = session.user as { role?: string; tf?: boolean };
  const role = user.role ?? "customer";
  const need2fa = process.env.ADMIN_REQUIRE_2FA === "1" && !user.tf;

  let counts: AdminQueueCounts = {
    lowStock: 0,
    outOfStock: 0,
    toShip: 0,
    ordersPaid: 0,
    ordersProcessing: 0,
    returnsPending: 0,
    returnsRequested: 0,
    returnsApproved: 0,
    returnsReceived: 0,
    reviewsPending: 0,
    overdueShip: 0,
    alerts: 0,
  };
  if (!need2fa) {
    await maybeExpireStaleOrders();
    const { lowStockThreshold: t } = await getSettings();
    counts = await getAdminQueueCounts(t);
  }

  return (
    <div className="admin-shell">
      <AdminNav counts={counts} role={role} />
      <main className="admin-main">
        <PageTransition>{children}</PageTransition>
      </main>
    </div>
  );
}
