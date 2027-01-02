import { requireAdminPage } from "@/lib/requireAdmin";
import BackupsClient from "@/components/admin/BackupsClient";

export const dynamic = "force-dynamic";

export const metadata = { title: "Backups & Restore" };

export default async function AdminBackupsPage() {
  await requireAdminPage("/admin/backups", "backups:manage");
  return <BackupsClient />;
}
