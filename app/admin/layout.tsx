import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { requireAdminAny } from "@/lib/requireAdmin";
import { maybeExpireStaleOrders } from "@/lib/expiry";
import { prisma } from "@/lib/prisma";
import { getSettings } from "@/lib/settings";
import AdminNav from "@/components/admin/AdminNav";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: { default: "Admin", template: "%s | Admin" },
  robots: { index: false, follow: false, nocache: true },
};

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  // second check behind the middleware: only a logged-in admin sees any admin page
  const session = await requireAdminAny();
  if (!session) redirect("/login?next=/admin");
  const need2fa = process.env.ADMIN_REQUIRE_2FA === "1" && !(session.user as any)?.tf;

  let low = 0;
  if (!need2fa) {
    await maybeExpireStaleOrders();
    const { lowStockThreshold: t } = await getSettings();
    low = await prisma.variant.count({ where: { stock: { lte: t } } });
  }

  return (
    <div className="admin-shell">
      <AdminNav lowStock={low} />
      <main className="admin-main">{children}</main>
    </div>
  );
}
